import { edgeKey, type GraphIndex, type ViewEdge, type ViewNode } from './graphView';
import { isTestPath } from './testFiles';

interface Directory {
  path: string;
  label: string;
  directories: Map<string, Directory>;
  files: ViewNode[];
}

export interface DirectoryScope {
  expanded: ReadonlySet<string>;
  folder?: string;
  file?: string;
}

export const repositoryScope: DirectoryScope = { expanded: new Set() };
export const OVERVIEW_NODE_LIMIT = 150;
export const OVERVIEW_EDGE_LIMIT = 400;
const directoryId = (path: string) => '\0directory:' + path;

export function directoryTree(index: GraphIndex, hideTests: boolean, members?: ReadonlySet<string>) {
  const root: Directory = { path: '', label: '', directories: new Map(), files: [] };
  for (const node of index.nodes) {
    if (members && !members.has(node.id) || !node.package && hideTests && isTestPath(node.file)) continue;
    const parts = node.package ? [] : node.file.split('/').slice(0, -1);
    let parent = root;
    for (const part of parts) {
      let directory = parent.directories.get(part);
      if (!directory) {
        directory = { path: parent.path ? `${parent.path}/${part}` : part, label: part, directories: new Map(), files: [] };
        parent.directories.set(part, directory);
      }
      parent = directory;
    }
    parent.files.push(node);
  }

  const folders = new Map<string, Directory>();
  const ancestors = new Map<string, string[]>();
  function compress(directory: Directory, parents: string[]) {
    for (const node of directory.files) ancestors.set(node.id, parents);
    for (const [key, child] of directory.directories) {
      let end = child;
      let label = end.label;
      while (!end.files.length && end.directories.size === 1) {
        end = end.directories.values().next().value!;
        label += '/' + end.label;
      }
      end.label = label;
      directory.directories.set(key, end);
      const id = directoryId(end.path);
      folders.set(id, end);
      compress(end, [...parents, id]);
    }
  }
  compress(root, []);
  return { root, folders, ancestors, edges: index.edges };
}

type DirectoryTree = ReturnType<typeof directoryTree>;

export function projectDirectories(tree: DirectoryTree, scope: DirectoryScope, groupRoot = false) {
  const nodes: ViewNode[] = [];
  const owner = new Map<string, string>();
  const file = scope.file && tree.ancestors.has(scope.file) ? scope.file : undefined;
  const branch = file === undefined ? undefined : new Set(tree.ancestors.get(file));
  function visit(directory: Directory, parent?: string, collapsed?: string) {
    for (const node of directory.files) {
      if (file !== undefined && node.id !== file) continue;
      if (!collapsed) nodes.push({ ...node, parent });
      owner.set(node.id, collapsed ?? node.id);
    }
    for (const child of directory.directories.values()) addFolder(child, parent, collapsed);
  }
  function addFolder(directory: Directory, parent?: string, collapsed?: string) {
    const id = directoryId(directory.path);
    if (branch && !branch.has(id)) return;
    if (!collapsed) nodes.push({ id, label: directory.label, detail: directory.path, file: directory.path, folder: true, parent });
    visit(directory, id, collapsed ?? (scope.expanded.has(id) ? undefined : id));
  }
  const folder = scope.folder && tree.folders.get(scope.folder);
  if (folder) addFolder(folder);
  else if (groupRoot && !branch) {
    for (const child of tree.root.directories.values()) addFolder(child);
    for (const node of tree.root.files) {
      const id = node.package ? '\0overview:packages' : '\0overview:root-files';
      const label = node.package ? 'Packages' : 'Root files';
      if (!owner.has(id)) {
        nodes.push({ id, label, detail: label, file: '', folder: true });
        owner.set(id, id);
      }
      owner.set(node.id, id);
    }
  } else visit(tree.root);

  const grouped = new Map<string, ViewEdge>();
  for (const edge of tree.edges) {
    const source = owner.get(edge.source), target = owner.get(edge.target);
    if (!source || !target) continue;
    if (source === edge.source && target === edge.target) {
      grouped.set(edge.id, edge);
    } else if (source !== target) {
      const id = edgeKey(source, target);
      let group = grouped.get(id);
      if (!group) {
        group = { id, source, target, members: [], resolution: 'resolved' };
        grouped.set(id, group);
      }
      group.members!.push(edge);
      if (edge.cycle) group.cycle = true;
      if (edge.resolution !== 'resolved') group.resolution = 'heuristic';
    }
  }
  return { nodes, edges: [...grouped.values()], limited: nodes.length > OVERVIEW_NODE_LIMIT || grouped.size > OVERVIEW_EDGE_LIMIT,
    folders: [...(folder || tree.root).directories.values()].map(directory => ({ id: directoryId(directory.path), path: directory.path })) };
}

export function overviewProjection(tree: DirectoryTree, scope: DirectoryScope) {
  const requested = projectDirectories(tree, scope);
  if (!requested.limited) return { ...requested, coarser: false };
  const deepest = Math.max(0, ...[...scope.expanded].map(id => tree.folders.get(id)?.path.split('/').length ?? 0));
  const expanded = new Set([...scope.expanded].filter(id => (tree.folders.get(id)?.path.split('/').length ?? 0) < deepest));
  const coarser = projectDirectories(tree, { ...scope, expanded }, true);
  return coarser.limited ? { ...requested, coarser: false } : { ...coarser, coarser: true };
}

export function rankOverview(projection: Pick<ReturnType<typeof overviewProjection>, 'nodes' | 'edges'>) {
  const counts = new Map<string, number>();
  for (const { source, target, members } of projection.edges) {
    const weight = members?.length ?? 1;
    counts.set(source, (counts.get(source) ?? 0) + weight);
    if (target !== source) counts.set(target, (counts.get(target) ?? 0) + weight);
  }
  return projection.nodes.map(node => ({ node, count: counts.get(node.id) ?? 0 }))
    .sort((a, b) => b.count - a.count || a.node.detail.localeCompare(b.node.detail) || a.node.id.localeCompare(b.node.id));
}

export function revealDirectoryFile(tree: DirectoryTree, scope: DirectoryScope, id: string): DirectoryScope | undefined {
  const parents = tree.ancestors.get(id);
  if (!parents) return;
  const folder = scope.folder && parents.includes(scope.folder) ? scope.folder : undefined;
  const next = { folder, expanded: new Set([...scope.expanded, ...parents]) };
  if (!projectDirectories(tree, next).limited) return next;
  const branch = { folder: parents.at(-1), expanded: new Set(parents) };
  return !projectDirectories(tree, branch).limited ? branch : { expanded: new Set(parents), file: id };
}
