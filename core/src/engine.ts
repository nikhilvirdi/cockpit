import * as path from 'path';
import { isBuiltin } from 'node:module';
import { Project, SyntaxKind, Node, ts } from 'ts-morph';
import { DependencyGraph, DependencyIssue, ExternalImport, GraphEdge, GraphNode, GraphEngineOptions } from './types';
import { walkDirectory, toPosixPath, SUPPORTED_EXTENSIONS, isSourceFile } from './scanner';
import { configuredSourceFiles, loadTsConfig, loadTsConfigForFile, TsConfigInfo, workspaceSystem } from './tsconfig';
import { resolveImportTarget, resolveWorkspaceAlias } from './resolver';
import { isCommonJsRequire } from './commonJs';
import { sourceRange } from './sourceRange';
import { externalPackages } from './externalPackages';
import { fileFailure } from './fileDiagnostics';
import type { FileDiagnostic } from './types';

const graphProjects = new WeakMap<DependencyGraph, {
  project: Project;
  rootDir: string;
  diagnostics: Set<ts.Diagnostic>;
  fileConfigs: Map<string, TsConfigInfo>;
  usedFallback: Set<string>;
  fileDiagnostics: FileDiagnostic[];
  excludedFiles?: string[];
}>();

export function getGraphProject(graph: DependencyGraph) {
  return graphProjects.get(graph);
}

export function createAnalysisProject(rootDir: string, files: string[], explicitConfig?: string,
  configuredFiles?: Map<string, TsConfigInfo | undefined>, rootConfig = loadTsConfig(rootDir, explicitConfig)) {
  const projectFilesSet = new Set(files.map(file => path.resolve(file)));
  const diagnostics = new Set(rootConfig.diagnostics);
  const fileConfigs = new Map<string, TsConfigInfo>();
  const usedFallback = new Set<string>();
  const fileDiagnostics: FileDiagnostic[] = [];
  for (const file of projectFilesSet) {
    try {
      const config = configuredFiles?.get(file) ?? (explicitConfig ? rootConfig : loadTsConfigForFile(file, rootDir));
      fileConfigs.set(file, config);
      for (const diagnostic of config.diagnostics ?? []) diagnostics.add(diagnostic);
    } catch {
      fileFailure(fileDiagnostics, toPosixPath(path.relative(rootDir, file)), 'load', 'The file configuration could not be loaded.');
    }
  }

  const project = new Project({
    skipAddingFilesFromTsConfig: true,
    compilerOptions: { target: ts.ScriptTarget.ES2022, ...rootConfig.compilerOptions, allowJs: true, noEmit: true },
    resolutionHost: host => ({
      resolveModuleNames: (names, importer, _reused, redirected, options, sourceFile) => {
        const config = fileConfigs.get(path.resolve(importer));
        const localOptions = { ...options, ...config?.compilerOptions };
        const modes = new Map<string, Set<ts.ResolutionMode>>();
        for (const statement of sourceFile?.statements ?? []) {
          const specifier = ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)
            ? statement.moduleSpecifier
            : ts.isImportEqualsDeclaration(statement) && ts.isExternalModuleReference(statement.moduleReference)
              ? statement.moduleReference.expression : undefined;
          if (specifier && ts.isStringLiteral(specifier)) {
            const specifierModes = modes.get(specifier.text) ?? new Set<ts.ResolutionMode>();
            specifierModes.add(ts.getModeForUsageLocation(sourceFile!, specifier, localOptions));
            modes.set(specifier.text, specifierModes);
          }
        }
        return names.map(specifier => {
          // ts-morph 25 exposes name-based hooks, so mixed resolution modes resolve only if they agree.
          const specifierModes = modes.get(specifier) ?? [undefined];
          const resolutions = [...specifierModes].map(mode =>
            ts.resolveModuleName(specifier, importer, localOptions, host, undefined, redirected, mode).resolvedModule);
          const [resolved] = resolutions;
          if (resolutions.some(result => result?.resolvedFileName !== resolved?.resolvedFileName)) return undefined;
          if (resolved || !config) return resolved;
          // The existing file resolver covers workspace aliases and extension mappings.
          const target = resolveImportTarget({
            rootDir, fromFilePath: importer, specifier, tsConfigInfo: config, projectFilesSet
          });
          if (target) usedFallback.add(path.resolve(importer));
          return target ? { resolvedFileName: toPosixPath(target) } : undefined;
        });
      }
    })
  });

  for (const file of projectFilesSet) {
    try {
      if (project.addSourceFileAtPathIfExists(file)) continue;
    } catch {
      // A source that cannot be loaded still appears in the coverage report.
    }
    fileFailure(fileDiagnostics, toPosixPath(path.relative(rootDir, file)), 'load', 'The source file could not be loaded.');
  }
  return { project, rootDir, diagnostics, projectFilesSet, fileConfigs, usedFallback, fileDiagnostics };
}

/**
 * Builds a dependency graph for a TypeScript/JavaScript project folder.
 * 
 * @param targetPath Absolute or relative path to the project directory
 * @param options Optional configuration (e.g. custom tsconfig path)
 * @returns DependencyGraph containing nodes and edges
 */
export function buildDependencyGraph(targetPath: string, options?: GraphEngineOptions): DependencyGraph {
  const rootDir = path.resolve(targetPath);

  // Discover source files and retain the project for semantic analysis of the same snapshot.
  const discovered = walkDirectory(rootDir, name => (isSourceFile(name) &&
    SUPPORTED_EXTENSIONS.has(path.extname(name).toLowerCase())) || /^(tsconfig|jsconfig)(?:\..+)?\.json$/i.test(name)).sort();
  const sourceFiles = discovered.filter(isSourceFile);
  const rootConfig = loadTsConfig(rootDir, options?.tsConfigPath);
  const selected = configuredSourceFiles(rootDir, sourceFiles, options?.tsConfigPath, discovered.filter(file => !isSourceFile(file)));
  const scannedFiles = [...selected.keys()];
  const excludedFiles = sourceFiles.filter(file => !selected.has(file)).map(file => toPosixPath(path.relative(rootDir, file)));
  const context = createAnalysisProject(rootDir, scannedFiles, options?.tsConfigPath, selected, rootConfig);
  const { project, projectFilesSet, fileConfigs } = context;

  // Construct nodes
  const nodes: GraphNode[] = scannedFiles.map(filePath => {
    const relPath = path.relative(rootDir, filePath);
    return {
      id: toPosixPath(relPath),
      path: toPosixPath(path.resolve(filePath))
    };
  });

  // Sort nodes alphabetically by id for deterministic output
  nodes.sort((a, b) => a.id.localeCompare(b.id));

  // Extract imports and requires, resolve targets to build edges
  const edgesByPair = new Map<string, GraphEdge>();
  const dependencyIssues: DependencyIssue[] = [];
  const externalImports: ExternalImport[] = [];
  const externalPackageName = externalPackages(rootDir, projectFilesSet);
  const checker = project.getTypeChecker().compilerObject;
  const system = workspaceSystem(rootDir);
  const moduleCaches = new Map<TsConfigInfo | undefined, ts.ModuleResolutionCache>();

  function compilerAgrees(importer: string, specifier: string, literal: Node | undefined, target: string) {
    const config = fileConfigs.get(importer);
    const options = { ...project.getCompilerOptions(), ...config?.compilerOptions };
    let cache = moduleCaches.get(config);
    if (!cache) {
      cache = ts.createModuleResolutionCache(rootDir, name => system.useCaseSensitiveFileNames ? name : name.toLowerCase(), options);
      moduleCaches.set(config, cache);
    }
    const node = literal?.compilerNode;
    const mode = node && ts.isStringLiteralLike(node) ? ts.getModeForUsageLocation(node.getSourceFile(), node, options) : undefined;
    try {
      const name = ts.resolveModuleName(specifier, importer, options, system, cache, undefined, mode).resolvedModule?.resolvedFileName;
      return !!name && path.resolve(name) === target;
    } catch {
      // An independent compiler check must never change the existing graph.
      return false;
    }
  }

  function collectDependencies(sourceFile: ReturnType<Project['getSourceFiles']>[number], fromFilePath: string, fromRelative: string) {
    const config = fileConfigs.get(fromFilePath);
    const configFile = config?.configPath && toPosixPath(path.relative(rootDir, config.configPath));
    const configurations = configFile && !configFile.startsWith('../') && !path.isAbsolute(configFile) ? [configFile] : undefined;
    const rawSpecifiers: { specifier: string; site: Node; literal?: Node }[] = [];
    const rangeOf = (node: Node) => sourceRange(fromRelative, sourceFile.compilerNode, node.getStart(), node.getEnd());

    // Static imports: import ... from '...' and import '...'
    for (const importDecl of sourceFile.getImportDeclarations()) {
      const specifier = importDecl.getModuleSpecifierValue();
      if (specifier) {
        rawSpecifiers.push({ specifier, site: importDecl, literal: importDecl.getModuleSpecifier() });
      }
    }

    // Re-exports with module specifiers: export ... from '...'
    for (const exportDecl of sourceFile.getExportDeclarations()) {
      const specifier = exportDecl.getModuleSpecifierValue();
      if (specifier) {
        rawSpecifiers.push({ specifier, site: exportDecl, literal: exportDecl.getModuleSpecifier() });
      }
    }

    // TypeScript import equals: import x = require('...')
    for (const importEquals of sourceFile.getDescendantsOfKind(SyntaxKind.ImportEqualsDeclaration)) {
      const moduleRef = importEquals.getModuleReference();
      if (Node.isExternalModuleReference(moduleRef)) {
        const expr = moduleRef.getExpression();
        if (expr) {
          const rawText = expr.getText();
          const clean = rawText.replace(/^['"`]|['"`]$/g, '').trim();
          if (clean) {
            rawSpecifiers.push({ specifier: clean, site: importEquals, literal: expr });
          }
        }
      }
    }

    // Literal require('...') and import('...') calls contribute file dependencies.
    for (const callExpr of sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      const expr = callExpr.getExpression();
      if (expr.getKind() === SyntaxKind.ImportKeyword || isCommonJsRequire(expr.compilerNode, checker)) {
        const [argument] = callExpr.getArguments();
        if (Node.isStringLiteral(argument) || Node.isNoSubstitutionTemplateLiteral(argument)) {
          rawSpecifiers.push({ specifier: argument.getLiteralValue(), site: callExpr, literal: argument });
        } else {
          const at = rangeOf(callExpr);
          dependencyIssues.push({ at, kind: 'import', resolution: 'unresolved', evidence: [at], reason: 'The module path is computed at runtime.' });
        }
      }
    }

    // Resolve each specifier to a project file
    rawSpecifiers.sort((a, b) => a.site.getStart() - b.site.getStart());
    for (const { specifier, site, literal } of rawSpecifiers) {
      const localTarget = resolveImportTarget({
        rootDir,
        fromFilePath,
        specifier,
        tsConfigInfo: config,
        projectFilesSet
      });
      const declarations = !localTarget && literal ? checker.getSymbolAtLocation(literal.compilerNode)?.declarations : undefined;
      const candidate = !localTarget && !options?.tsConfigPath &&
        resolveWorkspaceAlias(specifier, config, rootConfig, rootDir, projectFilesSet);
      const workspaceTarget = candidate && !declarations?.some(declaration =>
        path.resolve(declaration.getSourceFile().fileName) !== candidate) ? candidate : undefined;
      const resolvedTarget = localTarget ?? workspaceTarget;

      if (resolvedTarget) {
        const toRelative = toPosixPath(path.relative(rootDir, resolvedTarget));

        const edgeKey = JSON.stringify([fromRelative, toRelative]);
        const evidence = rangeOf(site);
        const resolution = !workspaceTarget && compilerAgrees(fromFilePath, specifier, literal, resolvedTarget) ? 'resolved' : 'heuristic';
        const edgeConfigurations = workspaceTarget && rootConfig.configPath
          ? [...new Set([...(configurations ?? []), toPosixPath(path.relative(rootDir, rootConfig.configPath))])] : configurations;
        const existing = edgesByPair.get(edgeKey);
        if (existing) {
          existing.evidence.push(evidence);
          if (resolution === 'resolved') existing.resolution = resolution;
          if (workspaceTarget && edgeConfigurations) {
            existing.configurations = [...new Set([...(existing.configurations ?? []), ...edgeConfigurations])];
          }
        } else edgesByPair.set(edgeKey, { from: fromRelative, to: toRelative, kind: 'import', resolution, evidence: [evidence],
          ...(edgeConfigurations && { configurations: edgeConfigurations }) });
      } else if (!isBuiltin(specifier)) {
        const packageName = externalPackageName(fromFilePath, specifier, config,
          declarations ? declarations.map(declaration => declaration.getSourceFile().fileName) : []);
        if (packageName) externalImports.push({ at: rangeOf(site), specifier: specifier.slice(0, 1024), packageName });
        if (!declarations?.length) {
          const at = rangeOf(site);
          dependencyIssues.push({ at, kind: 'import', resolution: 'unresolved', evidence: [at], specifier: specifier.slice(0, 1024),
            reason: 'The module could not be resolved with the source and configuration in this workspace.' });
        }
      }
    }
  }

  for (const sourceFile of project.getSourceFiles()) {
    const fromFilePath = path.resolve(sourceFile.getFilePath());
    const fromRelative = toPosixPath(path.relative(rootDir, fromFilePath));
    try {
      collectDependencies(sourceFile, fromFilePath, fromRelative);
    } catch {
      fileFailure(context.fileDiagnostics, fromRelative, 'dependencies', 'Some dependencies in this file could not be analyzed.');
    }
  }

  // Sort edges deterministically by from, then by to
  const edges = [...edgesByPair.values()];
  edges.sort((a, b) => {
    const fromDiff = a.from.localeCompare(b.from);
    if (fromDiff !== 0) return fromDiff;
    return a.to.localeCompare(b.to);
  });

  const graph: DependencyGraph = {
    nodes,
    edges,
    ...(context.fileDiagnostics.length && { fileDiagnostics: context.fileDiagnostics }),
    ...(externalImports.length && { externalImports }),
    ...(dependencyIssues.length && { dependencyIssues: dependencyIssues.sort((a, b) =>
      a.at.file.localeCompare(b.at.file) || a.at.startLine - b.at.startLine || a.at.startColumn - b.at.startColumn) })
  };
  graphProjects.set(graph, { ...context, excludedFiles });

  return graph;
}
