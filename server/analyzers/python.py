"""Analyze Python source without importing project modules."""
import ast
from collections import defaultdict
from configparser import ConfigParser, Error as ConfigError
import io
import json
import os
from pathlib import Path
import re
import sys
import tokenize
import tomllib

import jedi


def is_main_guard(node):
    match node:
        case ast.If(test=ast.Compare(left=ast.Name(id="__name__"), ops=[ast.Eq()], comparators=[ast.Constant(value="__main__")])):
            return True
        case ast.If(test=ast.Compare(left=ast.Constant(value="__main__"), ops=[ast.Eq()], comparators=[ast.Name(id="__name__")])):
            return True
        case _:
            return False


def analyze(root):
    result = dict(version=1, tool="jedi 0.19.2", files=[], fileSkips=[], callables=[], dependencies=[], dependencyIssues=[],
                  externalImports=[], calls=[], diagnostics=[], entryPoints=[])
    projects = {}
    configurations_by_file = {}
    packages_by_file = {}
    scripts = {}
    declarations = {}
    constructors = {}
    scopes = {}
    mutable_members = set()

    def report(message):
        if message not in result["diagnostics"] and len(result["diagnostics"]) < 100:
            result["diagnostics"].append(message)

    def relative(file):
        try:
            return Path(file).resolve().relative_to(root).as_posix()
        except (ValueError, TypeError):
            return None

    def project_settings(project_root):
        paths, configurations, packages = [], [], {}

        def table(value):
            return value if isinstance(value, dict) else {}

        def sequence(value):
            return value if isinstance(value, list) else []

        def dependencies(entries):
            for entry in entries:
                if not isinstance(entry, str):
                    continue
                match = re.match(r"^\s*([a-zA-Z0-9][a-zA-Z0-9_.-]*)(?=[\s\[<>=!~;@]|$)", entry)
                if match:
                    name = match[1]
                    packages.setdefault(name.lower().replace("-", "_"), name)

        def add(config, candidates):
            for candidate in candidates:
                if not isinstance(candidate, str) or not candidate.strip():
                    continue
                try:
                    directory = (project_root / candidate.strip()).resolve()
                    local = relative(directory) is not None and directory.is_dir()
                except (ValueError, OSError):
                    local = False
                if not local:
                    report(f"Python ignored a missing or out-of-workspace source directory in {relative(config)}.")
                    continue
                paths.append(str(directory))
                if relative(config) not in configurations:
                    configurations.append(relative(config))

        for name in ("pyrightconfig.json", "pyproject.toml", "setup.cfg", "requirements.txt"):
            config = project_root / name
            if not config.is_file():
                continue
            try:
                if config.stat().st_size > 1024 * 1024:
                    report(f"Python configuration {relative(config)} exceeded the size limit.")
                    continue
                text = config.read_text(encoding="utf-8-sig")
                if name == "pyrightconfig.json":
                    add(config, sequence(table(json.loads(text)).get("extraPaths")))
                elif name == "pyproject.toml":
                    metadata = tomllib.loads(text)
                    project = table(metadata.get("project"))
                    dependencies(sequence(project.get("dependencies")))
                    for extra in table(project.get("optional-dependencies")).values():
                        dependencies(sequence(extra))
                    tool = table(metadata.get("tool"))
                    poetry = table(tool.get("poetry"))
                    dependencies(package for package in table(poetry.get("dependencies")) if package != "python")
                    setuptools = table(tool.get("setuptools"))
                    where = table(table(setuptools.get("packages")).get("find")).get("where")
                    add(config, [table(setuptools.get("package-dir")).get(""), *sequence(where),
                                 *(table(package).get("from") for package in sequence(poetry.get("packages"))),
                                 *sequence(table(tool.get("pyright")).get("extraPaths"))])
                elif name == "requirements.txt":
                    dependencies(text.splitlines())
                else:
                    parsed = ConfigParser(interpolation=None)
                    parsed.read_string(text)
                    dependencies(parsed.get("options", "install_requires", fallback="").splitlines())
                    package_dir = parsed.get("options", "package_dir", fallback="")
                    where = parsed.get("options.packages.find", "where", fallback="")
                    add(config, [line.partition("=")[2] for line in package_dir.splitlines() if line.strip().startswith("=")]
                        + where.replace(",", "\n").splitlines())
            except (ValueError, OSError, ConfigError):
                report(f"Python could not read configuration {relative(config)}.")
        return paths, configurations, packages

    for directory, folders, names in os.walk(root):
        folders[:] = sorted(folder for folder in folders if not folder.startswith(".")
                            and folder not in {"__pycache__", "node_modules", "dist", "build", "target", "venv"})
        for name in sorted(names):
            if not name.endswith(".py"):
                continue
            file = Path(directory, name)
            rel = relative(file)
            try:
                with tokenize.open(file) as stream:
                    source = stream.read()
                tree = ast.parse(source, filename=rel)
                tokens = list(tokenize.generate_tokens(io.StringIO(source).readline))
            except (SyntaxError, UnicodeError, OSError, tokenize.TokenError):
                report(f"Python could not parse {rel}.")
                result["fileSkips"].append([rel, "parse-error"])
                continue
            rows = source.split("\n")
            result["files"].append([rel, "python"])
            project_root = root
            for parent in file.parents:
                if parent == root or any((parent / marker).is_file() for marker in ("pyproject.toml", "pyrightconfig.json", "setup.cfg", "setup.py")):
                    project_root = parent
                    break
            if project_root not in projects:
                extra, configuration, packages = project_settings(project_root)
                search = list(dict.fromkeys([*extra, *(str(p) for p in (project_root / "src", project_root) if p.is_dir())]))
                projects[project_root] = (jedi.Project(project_root, environment_path=sys.prefix,
                    load_unsafe_extensions=False, sys_path=search, smart_sys_path=False), configuration, packages)
            project, configurations_by_file[rel], packages_by_file[rel] = projects[project_root]
            scripts[rel] = (jedi.Script(source, path=file, project=project), tree, rows, tokens)

    def position(rows, line, byte):
        return len(rows[line - 1].encode("utf-8")[:byte].decode("utf-8"))

    def location(file, rows, node):
        return [file, node.lineno - 1, position(rows, node.lineno, node.col_offset),
                node.end_lineno - 1, position(rows, node.end_lineno, node.end_col_offset)]

    class Declarations(ast.NodeVisitor):
        def __init__(self, file, rows, tokens):
            self.file, self.rows = file, rows
            self.stack = []
            self.names = {token.start: tokens[i + 1].start for i, token in enumerate(tokens[:-1])
                          if token.type == tokenize.NAME and token.string in {"def", "class"}}
            for i, token in enumerate(tokens[:-2]):
                if token.string == "async" and tokens[i + 1].string == "def":
                    self.names[token.start] = tokens[i + 2].start

        def visit_ClassDef(self, node):
            self.stack.append(node)
            self.generic_visit(node)
            self.stack.pop()

        def visit_FunctionDef(self, node):
            loc = location(self.file, self.rows, node)
            owner = self.stack[-1] if self.stack else None
            method = isinstance(owner, ast.ClassDef)
            decorators = [d.id for d in node.decorator_list if isinstance(d, ast.Name)]
            static = decorators == ["staticmethod"] and len(node.decorator_list) == 1
            if static:
                decorator = node.decorator_list[0]
                try:
                    binding = scripts[self.file][0].goto(decorator.lineno, position(self.rows, decorator.lineno, decorator.col_offset))
                    static = bool(binding) and all(item.module_name == "builtins" for item in binding)
                except (ValueError, TypeError, NotImplementedError, RecursionError):
                    static = False
            constructor = method and node.name == "__init__"
            kind = "constructor" if constructor else "static-method" if method and static else "method" if method else "function"
            result["callables"].append([loc, ".".join([item.name for item in self.stack] + [node.name]), kind])
            scopes[node] = loc
            name_at = self.names.get((node.lineno, loc[2]))
            if name_at:
                declarations[(self.file, *name_at)] = (loc, node.name, bool(node.decorator_list) and not static or method and not static and not constructor)
            if constructor and not node.decorator_list and not owner.decorator_list and not owner.keywords \
                    and not owner.bases and not any(isinstance(item, ast.FunctionDef) and item.name == "__new__" for item in owner.body):
                key = self.names.get((owner.lineno, position(self.rows, owner.lineno, owner.col_offset)))
                if key:
                    constructors[(self.file, *key)] = (loc, owner.name, False)
            self.stack.append(node)
            self.generic_visit(node)
            self.stack.pop()

        visit_AsyncFunctionDef = visit_FunctionDef

        def visit_Attribute(self, node):
            if isinstance(node.ctx, (ast.Store, ast.Del)):
                mutable_members.add(node.attr)
            self.generic_visit(node)

    for file, (_, tree, rows, tokens) in scripts.items():
        Declarations(file, rows, tokens).visit(tree)
        if any(is_main_guard(statement) for statement in tree.body):
            result["entryPoints"].append(file)

    for file, (script, tree, rows, tokens) in scripts.items():
        tokens_by_line = defaultdict(list)
        for token in tokens:
            if token.type == tokenize.NAME:
                tokens_by_line[token.start[0]].append(token)
        def targets(line, col):
            try:
                return script.goto(line, col, follow_imports=True)
            except (ValueError, TypeError, NotImplementedError, RecursionError):
                report(f"Jedi could not resolve some references in {file}.")
                return []

        class Calls(ast.NodeVisitor):
            caller = None
            deferred = False

            def visit_FunctionDef(self, node):
                for expression in [*node.decorator_list, *node.args.defaults, *filter(None, node.args.kw_defaults)]:
                    self.visit(expression)
                saved, deferred = self.caller, self.deferred
                self.caller, self.deferred = scopes[node], False
                for statement in node.body:
                    self.visit(statement)
                self.caller, self.deferred = saved, deferred

            visit_AsyncFunctionDef = visit_FunctionDef

            def visit_Lambda(self, node):
                saved = self.deferred
                self.deferred = True
                self.visit(node.body)
                self.deferred = saved

            def visit_Call(self, node):
                loc = location(file, rows, node)
                func = node.func
                found = []
                direct_receiver = True
                if isinstance(func, ast.Name):
                    found = targets(func.lineno, position(rows, func.lineno, func.col_offset))
                elif isinstance(func, ast.Attribute):
                    found = targets(func.end_lineno, position(rows, func.end_lineno, func.end_col_offset) - len(func.attr))
                    receiver = func.value
                    if isinstance(receiver, ast.Name):
                        owners = targets(receiver.lineno, position(rows, receiver.lineno, receiver.col_offset))
                        direct_receiver = len(owners) == 1 and owners[0].type in {"module", "class"}
                    else:
                        direct_receiver = False
                candidates = []
                kind = "call"
                external = bool(found)
                for item in found:
                    target_file = relative(item.module_path)
                    external = external and target_file is None
                    key = (target_file, item.line, item.column)
                    if key in constructors:
                        kind = "construct"
                        candidates.append(constructors[key])
                    elif key in declarations:
                        candidates.append(declarations[key])
                if candidates and len(found) == 1 and direct_receiver and not candidates[0][2] and not self.deferred \
                        and candidates[0][1] not in mutable_members:
                    result["calls"].append([loc, self.caller, candidates[0][0], kind])
                elif not external:
                    result["calls"].append([loc, self.caller, None, kind,
                        "Python dispatch is ambiguous." if candidates else "Jedi could not establish a project call target.",
                        candidates[0][0] if len(candidates) == 1 else None])
                self.generic_visit(node)

            def visit_Import(self, node):
                loc = location(file, rows, node)
                bindings = {}
                for token in (token for line in range(node.lineno, node.end_lineno + 1) for token in tokens_by_line[line]):
                    if token.string in {"from", "import", "as"}:
                        continue
                    if not ((node.lineno, loc[2]) <= token.start < (node.end_lineno, loc[4])):
                        continue
                    resolved = targets(*token.start)
                    bindings[token.start] = (token.string, resolved)
                    for item in resolved:
                        target = relative(item.module_path)
                        if target in scripts and target != file:
                            result["dependencies"].append([loc, target, "import", configurations_by_file[file]])

                from_import = isinstance(node, ast.ImportFrom)
                first = node.names[0]
                module_bindings = [item for start, (_, found) in bindings.items()
                                   if start < (first.lineno, position(rows, first.lineno, first.col_offset)) for item in found] if from_import else []
                for alias in node.names:
                    at = location(file, rows, alias)
                    name = alias.name.rsplit(".", 1)[-1]
                    matched = next((found for start, (spelling, found) in bindings.items()
                                    if spelling == name and (alias.lineno, at[2]) <= start < (alias.end_lineno, at[4])), [])
                    specifier = (node.module or "") if from_import else alias.name
                    top_level = specifier.split(".", 1)[0]
                    if top_level and not (from_import and node.level) and top_level not in sys.stdlib_module_names:
                        resolved = [*module_bindings, *matched]
                        if not any(relative(item.module_path) in scripts for item in resolved):
                            package = packages_by_file[file].get(top_level.lower())
                            if not package and any(item.module_path and "site-packages" in Path(item.module_path).parts for item in resolved):
                                package = top_level
                            if package:
                                result["externalImports"].append([loc, specifier[:1024], package[:1024]])
                    if not matched and alias.name != "*":
                        module = ("." * node.level + (node.module or "")) if isinstance(node, ast.ImportFrom) else ""
                        specifier = f"{module} import {alias.name}" if module else alias.name
                        result["dependencyIssues"].append([at, specifier[:1024], "import",
                            "Jedi could not resolve this import with the available Python source and interpreter."])

            visit_ImportFrom = visit_Import

        Calls().visit(tree)
    return result


if __name__ == "__main__":
    if jedi.__version__ != "0.19.2" or sys.version_info[:2] != (3, 13):
        sys.exit("Expected Python 3.13 and Jedi 0.19.2")
    print(json.dumps(analyze(Path(sys.argv[1]).resolve()), ensure_ascii=True))
