import * as path from 'path';
import { fileFailure } from './fileDiagnostics';
import type { FileDiagnostic } from './types';
import {
  Project,
  Node,
  type SourceFile,
  SyntaxKind,
  ts,
  PropertyAccessExpression,
  ElementAccessExpression
} from 'ts-morph';
import { GraphNode, GraphEdge, SourceRange, SymbolUsageItem, sourceRangeKey } from './types';
import { toPosixPath } from './scanner';
import { resolveImportTarget } from './resolver';
import type { TsConfigInfo } from './tsconfig';
import { sourceRange } from './sourceRange';

/**
 * Determines the nearest enclosing named scope for an AST node:
 * - Function declaration/expression/arrow function (prefer nearest named one; for anonymous arrow assigned to const, const name)
 * - Class method (ClassName.methodName)
 * - Module-level / top-level code ("<module>")
 */
export function getEnclosingScopeName(refNode: Node): string {
  let curr: Node | undefined = refNode.getParent();

  while (curr && !Node.isSourceFile(curr)) {
    // 1. Class Method, Constructor, Getter, or Setter
    if (
      Node.isMethodDeclaration(curr) ||
      Node.isConstructorDeclaration(curr) ||
      Node.isGetAccessorDeclaration(curr) ||
      Node.isSetAccessorDeclaration(curr)
    ) {
      const classDecl =
        curr.getFirstAncestorByKind(SyntaxKind.ClassDeclaration) ||
        curr.getFirstAncestorByKind(SyntaxKind.ClassExpression);
      const className = classDecl?.getName() || '<anonymous>';
      const memberName = Node.isConstructorDeclaration(curr)
        ? 'constructor'
        : curr.getName();
      return `${className}.${memberName}`;
    }

    // 2. Named Function Declaration
    if (Node.isFunctionDeclaration(curr)) {
      const name = curr.getName();
      if (name) return name;
    }

    // 3. Arrow Function or Function Expression
    if (Node.isArrowFunction(curr) || Node.isFunctionExpression(curr)) {
      // If function expression has an explicit name, prefer it
      if (Node.isFunctionExpression(curr) && curr.getName()) {
        return curr.getName()!;
      }

      // Check VariableDeclaration: const handleLogin = () => {}
      const varDecl = curr.getFirstAncestorByKind(SyntaxKind.VariableDeclaration);
      if (varDecl) {
        return varDecl.getName();
      }

      // Check Class PropertyDeclaration: class Auth { handleLogin = () => {} }
      const propDecl = curr.getFirstAncestorByKind(SyntaxKind.PropertyDeclaration);
      if (propDecl) {
        const classDecl = propDecl.getFirstAncestorByKind(SyntaxKind.ClassDeclaration);
        const className = classDecl?.getName() || '<anonymous>';
        return `${className}.${propDecl.getName()}`;
      }

      // Check Object PropertyAssignment: const obj = { login: () => {} }
      const propAssign = curr.getFirstAncestorByKind(SyntaxKind.PropertyAssignment);
      if (propAssign) {
        return propAssign.getName();
      }
    }

    curr = curr.getParent();
  }

  return '<module>';
}

/**
 * Checks whether an AST reference is used strictly in a TypeScript type position.
 */
export function isTypeOnlyReference(refNode: Node, isTypeOnlyImport: boolean): boolean {
  if (isTypeOnlyImport) return true;

  let curr: Node | undefined = refNode;
  while (curr && !Node.isSourceFile(curr)) {
    if (
      Node.isTypeNode(curr) ||
      Node.isTypeAliasDeclaration(curr) ||
      Node.isInterfaceDeclaration(curr)
    ) {
      return true;
    }
    curr = curr.getParent();
  }

  return false;
}

/**
 * Finds references bound to the same compiler symbol in the source file.
 */
function findNodeReferences(node: Node, references: ReadonlyMap<ts.Symbol, Node[]>): Node[] {
  const symbol = node.getSymbol()?.compilerSymbol;
  return symbol ? references.get(symbol) ?? [] : [];
}

/**
 * Traces symbol-level usage for each import edge in the dependency graph.
 */
export function traceSymbolUsages(
  project: Project,
  nodes: GraphNode[],
  edges: GraphEdge[],
  rootDir: string,
  fileConfigs?: ReadonlyMap<string, TsConfigInfo>,
  fileDiagnostics: FileDiagnostic[] = []
): SymbolUsageItem[] {
  const projectFilesSet = new Set(nodes.map(n => path.resolve(n.path)));

  const nodeMap = new Map<string, GraphNode>();
  for (const node of nodes) {
    nodeMap.set(node.id, node);
  }

  const usages: SymbolUsageItem[] = [];
  const visitedKeySet = new Set<string>();
  const checker = project.getTypeChecker().compilerObject;
  const declarations = new Map<ts.Symbol, SourceRange | undefined>();

  function declarationFor(binding?: ts.Symbol) {
    if (!binding) return;
    const symbol = binding.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(binding) : binding;
    if (!declarations.has(symbol)) {
      const candidates = (symbol.declarations ?? []).filter(node => !ts.isSourceFile(node)
        && projectFilesSet.has(path.resolve(node.getSourceFile().fileName)));
      const target = symbol.valueDeclaration && candidates.includes(symbol.valueDeclaration) ? symbol.valueDeclaration
        : candidates.length === 1 ? candidates[0] : undefined;
      const source = target?.getSourceFile();
      declarations.set(symbol, source && target && sourceRange(toPosixPath(path.relative(rootDir, source.fileName)),
        source, target.getStart(source), target.getEnd()));
    }
    return declarations.get(symbol);
  }

  function recordUsage(item: Omit<SymbolUsageItem, 'line' | 'at' | 'declaration'>, occurrence: Node, binding?: ts.Symbol) {
    const source = occurrence.getSourceFile().compilerNode;
    const at = sourceRange(item.usedInFile, source, occurrence.getStart(), occurrence.getEnd());
    const key = JSON.stringify([item.fromFile, item.importedSymbol, item.typeOnly, sourceRangeKey(at)]);
    if (!visitedKeySet.has(key)) {
      visitedKeySet.add(key);
      const declaration = declarationFor(binding);
      usages.push({ ...item, line: at.startLine + 1, at, ...(declaration && { declaration }) });
    }
  }

  const edgesByConsumer = new Map<string, GraphEdge[]>();
  for (const edge of edges) {
    const dependencies = edgesByConsumer.get(edge.from) ?? [];
    dependencies.push(edge);
    edgesByConsumer.set(edge.from, dependencies);
  }

  for (const [fromFile, dependencies] of edgesByConsumer) {
    const consumerNode = nodeMap.get(fromFile);
    if (!consumerNode) continue;

    const sourceFileA = project.getSourceFile(consumerNode.path);
    if (!sourceFileA) continue;
    try {
      traceFile(sourceFileA, consumerNode.path, dependencies);
    } catch {
      fileFailure(fileDiagnostics, fromFile, 'references', 'Some symbol references in this file could not be analyzed.');
    }
  }

  function traceFile(sourceFileA: SourceFile, consumerPath: string, dependencies: GraphEdge[]) {
    project.forgetNodesCreatedInBlock(() => {
      const references = new Map<ts.Symbol, Node[]>();
      function indexReference(identifier: Node) {
        const parent = identifier.getParent();
        const symbol = parent && Node.isShorthandPropertyAssignment(parent) && identifier === parent.getNameNode()
          ? checker.getShorthandAssignmentValueSymbol(parent.compilerNode)
          : parent && Node.isExportSpecifier(parent)
            ? identifier === parent.getNameNode() ? checker.getExportSpecifierLocalTargetSymbol(parent.compilerNode) : undefined
            : identifier.getSymbol()?.compilerSymbol;
        if (!symbol) return;
        const group = references.get(symbol) ?? [];
        group.push(identifier);
        references.set(symbol, group);
      }

      // Walk the AST without populating the compiler's token cache for the whole file.
      sourceFileA.forEachDescendant(descendant => {
        const compilerNode = descendant.compilerNode;
        if ('jsDoc' in compilerNode && compilerNode.jsDoc) {
          for (const doc of descendant.getChildrenOfKind(SyntaxKind.JSDoc)) {
            for (const identifier of doc.getDescendantsOfKind(SyntaxKind.Identifier)) indexReference(identifier);
          }
        }
        if (Node.isIdentifier(descendant)) indexReference(descendant);
      });
      for (const edge of dependencies) traceDependency(edge, consumerPath, sourceFileA, references);
    });
  }

  function traceDependency({ from: fromFile, to: toFile }: GraphEdge, consumerPath: string, sourceFileA: SourceFile,
    references: ReadonlyMap<ts.Symbol, Node[]>) {

    // 1. Process Import Declarations
    for (const importDecl of sourceFileA.getImportDeclarations()) {
      const specifier = importDecl.getModuleSpecifierValue();
      if (!specifier) continue;

      const resolvedPath = resolveImportTarget({
        rootDir,
        fromFilePath: consumerPath,
        specifier,
        tsConfigInfo: fileConfigs?.get(path.resolve(consumerPath)),
        projectFilesSet
      });

      if (!resolvedPath) continue;
      const resolvedRel = toPosixPath(path.relative(rootDir, resolvedPath));
      if (resolvedRel !== toFile) continue;

      const isTypeOnlyDecl = importDecl.isTypeOnly();

      // A. Named Imports: import { X, Y as Z } from './B'
      for (const namedImport of importDecl.getNamedImports()) {
        const importedSymbol = namedImport.getName();
        const idNode = namedImport.getAliasNode() || namedImport.getNameNode();
        const isTypeOnly = isTypeOnlyDecl || namedImport.isTypeOnly();

        const refs = findNodeReferences(idNode, references);

        for (const ref of refs) {
          if (ref.getSourceFile() !== sourceFileA) continue;
          if (ref === idNode || ref.getParent() === namedImport) continue;

          // Check if reference is in a destructured re-export: export { X as Y }
          const exportSpec = ref.getFirstAncestorByKind(SyntaxKind.ExportSpecifier);
          if (exportSpec) {
            const alias = exportSpec.getAliasNode()?.getText();
            recordUsage({
              importedSymbol,
              fromFile: toFile,
              usedInFile: fromFile,
              usedInScope: '<module>',
              typeOnly: isTypeOnly,
              note: alias ? `Re-exported as ${alias}` : 'Re-exported'
            }, ref, idNode.getSymbol()?.compilerSymbol);
            continue;
          }

          const scope = getEnclosingScopeName(ref);
          const typeOnly = isTypeOnlyReference(ref, isTypeOnly);

          recordUsage({
            importedSymbol,
            fromFile: toFile,
            usedInFile: fromFile,
            usedInScope: scope,
            typeOnly
          }, ref, idNode.getSymbol()?.compilerSymbol);
        }
      }

      // B. Default Import: import X from './B'
      const defaultImport = importDecl.getDefaultImport();
      if (defaultImport) {
        const importedSymbol = 'default';
        const idNode = defaultImport;
        const isTypeOnly = isTypeOnlyDecl;

        const refs = findNodeReferences(idNode, references);

        for (const ref of refs) {
          if (ref.getSourceFile() !== sourceFileA) continue;
          if (ref === idNode || ref.getParent() === importDecl) continue;

          const scope = getEnclosingScopeName(ref);
          const typeOnly = isTypeOnlyReference(ref, isTypeOnly);

          recordUsage({
            importedSymbol,
            fromFile: toFile,
            usedInFile: fromFile,
            usedInScope: scope,
            typeOnly
          }, ref, idNode.getSymbol()?.compilerSymbol);
        }
      }

      // C. Namespace Import: import * as utils from './B'
      const nsImport = importDecl.getNamespaceImport();
      if (nsImport) {
        const idNode = nsImport;
        const isTypeOnly = isTypeOnlyDecl;

        const refs = findNodeReferences(idNode, references);

        for (const ref of refs) {
          if (ref.getSourceFile() !== sourceFileA) continue;
          if (ref === idNode || ref.getParent() === importDecl) continue;

          const parent = ref.getParent();
          if (parent && Node.isPropertyAccessExpression(parent) && parent.getExpression() === ref) {
            // Member access: utils.hashPassword()
            const propAccess = parent as PropertyAccessExpression;
            const importedSymbol = propAccess.getName();
            const scope = getEnclosingScopeName(propAccess);
            const typeOnly = isTypeOnlyReference(propAccess, isTypeOnly);

            recordUsage({
              importedSymbol,
              fromFile: toFile,
              usedInFile: fromFile,
              usedInScope: scope,
              typeOnly
            }, propAccess, propAccess.getNameNode().getSymbol()?.compilerSymbol);
          } else if (parent && Node.isElementAccessExpression(parent) && parent.getExpression() === ref) {
            // Bracket access: utils['hashPassword']
            const elemAccess = parent as ElementAccessExpression;
            const arg = elemAccess.getArgumentExpression();
            if (arg && (Node.isStringLiteral(arg) || Node.isNoSubstitutionTemplateLiteral(arg))) {
              const importedSymbol = arg.getLiteralValue();
              const scope = getEnclosingScopeName(elemAccess);
              const typeOnly = isTypeOnlyReference(elemAccess, isTypeOnly);

              recordUsage({
                importedSymbol,
                fromFile: toFile,
                usedInFile: fromFile,
                usedInScope: scope,
                typeOnly
              }, elemAccess, checker.getPropertyOfType(checker.getTypeAtLocation(ref.compilerNode), importedSymbol));
            } else {
              const scope = getEnclosingScopeName(elemAccess);
              recordUsage({
                importedSymbol: '<dynamic>',
                fromFile: toFile,
                usedInFile: fromFile,
                usedInScope: scope,
                typeOnly: false,
                note: `${elemAccess.getText()} (dynamic member access)`
              }, elemAccess);
            }
          } else {
            // Whole namespace used
            const scope = getEnclosingScopeName(ref);
            const typeOnly = isTypeOnlyReference(ref, isTypeOnly);

            recordUsage({
              importedSymbol: '*',
              fromFile: toFile,
              usedInFile: fromFile,
              usedInScope: scope,
              typeOnly
            }, ref);
          }
        }
      }
    }

    // 2. Process Re-Export Declarations: export { X, Y as Z } from './B'
    for (const exportDecl of sourceFileA.getExportDeclarations()) {
      const specifier = exportDecl.getModuleSpecifierValue();
      if (!specifier) continue;

      const resolvedPath = resolveImportTarget({
        rootDir,
        fromFilePath: consumerPath,
        specifier,
        tsConfigInfo: fileConfigs?.get(path.resolve(consumerPath)),
        projectFilesSet
      });

      if (!resolvedPath) continue;
      const resolvedRel = toPosixPath(path.relative(rootDir, resolvedPath));
      if (resolvedRel !== toFile) continue;

      const isTypeOnlyExport = exportDecl.isTypeOnly();

      for (const namedExport of exportDecl.getNamedExports()) {
        const importedSymbol = namedExport.getName();
        const alias = namedExport.getAliasNode()?.getText();
        const typeOnly = isTypeOnlyExport || namedExport.isTypeOnly();

        recordUsage({
          importedSymbol,
          fromFile: toFile,
          usedInFile: fromFile,
          usedInScope: '<module>',
          typeOnly,
          note: alias ? `Re-exported as ${alias}` : 'Re-exported'
        }, namedExport.getNameNode(), checker.getExportSpecifierLocalTargetSymbol(namedExport.compilerNode));
      }
    }
  }

  // Sort usages deterministically by source position, then symbol and scope.
  usages.sort((a, b) => {
    const fileDiff = a.usedInFile.localeCompare(b.usedInFile);
    if (fileDiff !== 0) return fileDiff;
    const lineDiff = a.line - b.line;
    if (lineDiff !== 0) return lineDiff;
    const columnDiff = (a.at?.startColumn ?? 0) - (b.at?.startColumn ?? 0);
    if (columnDiff !== 0) return columnDiff;
    const symDiff = a.importedSymbol.localeCompare(b.importedSymbol);
    if (symDiff !== 0) return symDiff;
    return a.usedInScope.localeCompare(b.usedInScope);
  });

  return usages;
}
