import * as fs from 'fs';
import * as path from 'path';
import { ts } from 'ts-morph';
import { toPosixPath } from './scanner';

export interface TsConfigInfo {
  configPath?: string;
  baseUrl?: string;
  paths?: Record<string, string[]>;
  compilerOptions: ts.CompilerOptions;
  diagnostics?: readonly ts.Diagnostic[];
}

const workspaceSystems = new Map<string, ts.ParseConfigHost & ts.ModuleResolutionHost>();

export function workspaceSystem(rootDir: string) {
  const root = path.resolve(rootDir);
  const cached = workspaceSystems.get(root);
  if (cached) return cached;
  const isInside = (parent: string, file: string) => {
    const relative = path.relative(parent, file);
    return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  };
  const realRoot = ts.sys.realpath?.(root) ?? root;
  const inside = (file: string) => {
    if (!isInside(root, file)) return false;
    try { return isInside(realRoot, fs.realpathSync(file)); } catch { return false; }
  };
  const system = {
    useCaseSensitiveFileNames: ts.sys.useCaseSensitiveFileNames,
    getCurrentDirectory: () => root,
    fileExists: (file: string) => inside(file) && ts.sys.fileExists(file),
    directoryExists: (file: string) => inside(file) && ts.sys.directoryExists(file),
    readFile: (file: string) => inside(file) ? ts.sys.readFile(file) : undefined,
    // Source discovery already supplies the file list independently of config includes.
    readDirectory: () => []
  };
  workspaceSystems.set(root, system);
  return system;
}

function parseConfigFile(configPath: string, root: string) {
  const system = workspaceSystem(root);
  const filename = toPosixPath(configPath);
  const configFile = ts.readConfigFile(filename, system.readFile);
  if (configFile.error) {
    return { options: {}, references: undefined, diagnostics: [configFile.error] };
  }

  const parsed = ts.parseJsonConfigFileContent(
    configFile.config,
    system,
    path.dirname(configPath),
    undefined,
    filename
  );
  return {
    options: parsed.options,
    references: parsed.projectReferences,
    // Cockpit discovers source files independently of the config's include/exclude lists.
    diagnostics: parsed.errors.filter(error => error.code !== 18002 && error.code !== 18003)
  };
}

// A root analysis clears these caches so separate snapshots can change configuration.
const tsconfigCache = new Map<string, TsConfigInfo>();
const configFileCache = new Map<string, TsConfigInfo>();

const configNames = ['tsconfig.json', 'jsconfig.json', 'tsconfig.app.json', 'tsconfig.base.json'];

function readConfig(configPath: string, root: string): TsConfigInfo {
  const key = JSON.stringify([root, configPath]);
  const cached = configFileCache.get(key);
  if (cached) return cached;

  const parsed = parseConfigFile(configPath, root);
  const diagnostics = [...parsed.diagnostics];
  const compilerOptions = { ...parsed.options };
  let { baseUrl, paths } = compilerOptions;

  // Keep the existing workspace fallback for aliases referenced by a solution config.
  for (const ref of parsed.references ?? []) {
    const refPath = path.resolve(path.dirname(configPath), ref.path);
    const filename = workspaceSystem(root).directoryExists?.(refPath)
      ? path.join(refPath, 'tsconfig.json') : refPath;
    const referenced = parseConfigFile(filename, root);
    diagnostics.push(...referenced.diagnostics);
    baseUrl ??= referenced.options.baseUrl;
    if (referenced.options.paths) paths = { ...paths, ...referenced.options.paths };
  }

  const result = { configPath, baseUrl, paths, compilerOptions, diagnostics };
  configFileCache.set(key, result);
  return result;
}

/**
 * Find the nearest tsconfig.json or jsconfig.json by walking up from the given directory.
 * Respects extends chains and merges configurations.
 */
export function findNearestTsConfig(startDir: string, rootDir: string): TsConfigInfo {
  // Normalize paths
  const normalizedStart = path.resolve(startDir);
  const normalizedRoot = path.resolve(rootDir);

  // Check cache first
  const cacheKey = JSON.stringify([normalizedRoot, normalizedStart]);
  const cached = tsconfigCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  let currentDir = normalizedStart;
  let foundConfigPath: string | undefined;

  // Walk up from startDir to rootDir looking for tsconfig/jsconfig
  for (;;) {
    const relative = path.relative(normalizedRoot, currentDir);
    if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) break;
    foundConfigPath = configNames.map(name => path.join(currentDir, name)).find(workspaceSystem(normalizedRoot).fileExists);
    if (foundConfigPath || currentDir === normalizedRoot) break;
    const parentDir = path.dirname(currentDir);
    if (parentDir === currentDir) break;
    currentDir = parentDir;
  }

  const result = foundConfigPath ? readConfig(foundConfigPath, normalizedRoot) : { compilerOptions: {} };

  // Cache the result
  tsconfigCache.set(cacheKey, result);

  return result;
}

/**
 * Load tsconfig for a specific file, finding the nearest config in the directory hierarchy.
 * This is the new primary API for per-file resolution.
 */
export function loadTsConfigForFile(filePath: string, rootDir: string): TsConfigInfo {
  const fileDir = path.dirname(path.resolve(filePath));
  return findNearestTsConfig(fileDir, rootDir);
}

/**
 * Load tsconfig for the entire project (root-level).
 * Kept for backward compatibility and global config needs.
 */
export function loadTsConfig(targetDir: string, explicitConfigPath?: string): TsConfigInfo {
  tsconfigCache.clear();
  configFileCache.clear();
  workspaceSystems.clear();
  const root = path.resolve(targetDir);

  if (explicitConfigPath) return readConfig(path.resolve(explicitConfigPath), root);

  const diagnostics: ts.Diagnostic[] = [];
  const result: TsConfigInfo = { compilerOptions: {}, diagnostics };
  for (const name of configNames) {
    const candidate = path.join(targetDir, name);
    if (!workspaceSystem(root).fileExists(candidate)) continue;
    const config = readConfig(candidate, root);
    result.configPath ??= candidate;
    result.baseUrl ??= config.baseUrl;
    Object.assign(result.compilerOptions, config.compilerOptions);
    diagnostics.push(...(config.diagnostics ?? []));
    if (config.paths && Object.keys(config.paths).length > 0) {
      result.paths = config.paths;
      break;
    }
  }
  return result;
}
