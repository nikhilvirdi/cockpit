package main

import (
	"context"
	"encoding/json"
	"go/ast"
	"go/parser"
	"go/token"
	"go/types"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"golang.org/x/mod/modfile"
	"golang.org/x/tools/go/packages"
)

type result struct {
	Version          int       `json:"version"`
	Tool             string    `json:"tool"`
	Files            [][]any   `json:"files"`
	FileSkips        [][]any   `json:"fileSkips"`
	Callables        [][]any   `json:"callables"`
	EntryPoints      []string  `json:"entryPoints"`
	Packages         [][]any   `json:"packages"`
	Dependencies     [][]any   `json:"dependencies"`
	DependencyIssues [][]any   `json:"dependencyIssues"`
	ExternalImports  [][]any   `json:"externalImports"`
	Calls            [][]any   `json:"calls"`
	Diagnostics      []string  `json:"diagnostics"`
	CallSites        callSites `json:"callSites"`
	PartialTypeFiles []string  `json:"partialTypeFiles"`
	StopReason       string    `json:"stopReason,omitempty"`
}

type callSites struct {
	Resolved int `json:"resolved"`
	Total    int `json:"total"`
}

func main() {
	if len(os.Args) != 2 || !strings.HasPrefix(runtime.Version(), "go1.27.") {
		os.Exit(64)
	}
	root, err := filepath.Abs(os.Args[1])
	if err != nil {
		os.Exit(1)
	}
	out := result{Version: 1, Tool: "go/packages v0.52.0"}
	requirements := map[string][]string{}
	declaredModules := func(filename string) []string {
		if names, known := requirements[filename]; known {
			return names
		}
		var names []string
		defer func() { requirements[filename] = names }()
		info, err := os.Stat(filename)
		if err != nil || info.Size() > 1024*1024 {
			return nil
		}
		data, err := os.ReadFile(filename)
		if err != nil {
			return nil
		}
		file, err := modfile.Parse(filename, data, nil)
		if err != nil {
			return nil
		}
		local := map[string]bool{}
		for _, replacement := range file.Replace {
			if replacement.New.Version == "" {
				local[replacement.Old.Path] = true
			}
		}
		for _, required := range file.Require {
			if !local[required.Mod.Path] {
				names = append(names, required.Mod.Path)
			}
		}
		sort.Slice(names, func(i, j int) bool { return len(names[i]) > len(names[j]) })
		return names
	}
	relative := func(file string) string {
		name, err := filepath.Rel(root, file)
		if err != nil || name == ".." || strings.HasPrefix(name, ".."+string(filepath.Separator)) {
			return ""
		}
		return filepath.ToSlash(name)
	}
	projectFile := func(file string) string {
		name := relative(file)
		if strings.Contains("/"+name, "/vendor/") {
			return ""
		}
		return name
	}
	fset := token.NewFileSet()
	sources := map[string][]byte{}
	location := func(start, end token.Pos) []any {
		a, b := fset.PositionFor(start, false), fset.PositionFor(end, false)
		rel := relative(a.Filename)
		bytes, ok := sources[a.Filename]
		if !a.IsValid() || !b.IsValid() || a.Filename != b.Filename || rel == "" || !ok {
			return nil
		}
		return []any{rel, a.Line - 1, utf8.RuneCount(bytes[a.Offset-a.Column+1 : a.Offset]),
			b.Line - 1, utf8.RuneCount(bytes[b.Offset-b.Column+1 : b.Offset])}
	}
	directories := []string{}
	eligible := 0
	workspaces := map[string]string{}
	diagnostics := map[string]bool{}
	_ = filepath.WalkDir(root, func(path string, entry os.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if entry.IsDir() {
			if path != root && (strings.HasPrefix(entry.Name(), ".") || entry.Name() == "vendor" || entry.Name() == "node_modules") {
				return filepath.SkipDir
			}
			return nil
		}
		if strings.HasSuffix(entry.Name(), ".go") {
			eligible++
		}
		switch entry.Name() {
		case "go.mod":
			directories = append(directories, filepath.Dir(path))
		case "go.work":
			data, err := os.ReadFile(path)
			if err != nil {
				return nil
			}
			if work, err := modfile.ParseWork(path, data, nil); err == nil {
				for _, use := range work.Use {
					dir := filepath.FromSlash(use.Path)
					if !filepath.IsAbs(dir) {
						dir = filepath.Join(filepath.Dir(path), dir)
					}
					dir = filepath.Clean(dir)
					if relative(dir) != "" {
						if previous := workspaces[dir]; len(previous) < len(path) {
							workspaces[dir] = path
						}
					}
				}
			} else {
				diagnostics["Go could not parse a workspace configuration."] = true
			}
		}
		return nil
	})
	if len(directories) == 0 {
		directories = append(directories, root)
	}
	sort.Strings(directories)
	budget := func(name string, fallback int) int {
		value, err := strconv.Atoi(os.Getenv(name))
		if err != nil {
			return fallback
		}
		return max(100, min(34_000, value))
	}
	maximum := budget("COCKPIT_SEMANTIC_MAX_MS", 34_000)
	minimum := budget("COCKPIT_SEMANTIC_MIN_MS", 16_000)
	ctx, cancel := context.WithTimeout(context.Background(), time.Duration(min(maximum, max(minimum, eligible*90)))*time.Millisecond)
	defer cancel()
	seen := map[string]bool{}
	partial := map[string]bool{}
	seenCalls := map[string]bool{}
	workPatterns := map[string][]string{}
	for _, directory := range directories {
		if work := workspaces[directory]; work != "" {
			workPatterns[work] = append(workPatterns[work], filepath.ToSlash(directory)+"/...")
		}
	}
	loadedWorkspaces := map[string]bool{}
	for _, directory := range directories {
		env := append(os.Environ(), "GOPROXY=off", "GOSUMDB=off", "GOVCS=*:off", "GOTOOLCHAIN=local", "GOENV=off",
			"CGO_ENABLED=0", "GOPACKAGESDRIVER=off")
		patterns := []string{"./..."}
		vendorRoot := directory
		if work := workspaces[directory]; work != "" {
			if loadedWorkspaces[work] {
				continue
			}
			loadedWorkspaces[work] = true
			env = append(env, "GOWORK="+work)
			vendorRoot = filepath.Dir(work)
			patterns = workPatterns[work]
		} else {
			env = append(env, "GOWORK=off")
		}
		mode := "readonly"
		if info, err := os.Stat(filepath.Join(vendorRoot, "vendor", "modules.txt")); err == nil && info.Mode().IsRegular() {
			mode = "vendor"
		}
		env = append(env, "GOFLAGS=-mod="+mode)
		if ctx.Err() != nil {
			out.StopReason = "deadline"
			break
		}
		cfg := &packages.Config{Context: ctx, Dir: directory, Fset: fset, Env: env, Mode: packages.LoadAllSyntax | packages.NeedModule,
			ParseFile: func(files *token.FileSet, filename string, src []byte) (*ast.File, error) {
				tree, err := parser.ParseFile(files, filename, src, parser.SkipObjectResolution)
				return tree, err
			}}
		loaded, err := packages.Load(cfg, patterns...)
		if ctx.Err() != nil {
			out.StopReason = "deadline"
		}
		if err != nil || len(loaded) == 0 {
			diagnostics["Go could not load a module or workspace with the installed offline toolchain."] = true
			continue
		}
		var project []*packages.Package
		packages.Visit(loaded, func(pkg *packages.Package) bool {
			for _, filename := range pkg.GoFiles {
				if projectFile(filename) != "" {
					project = append(project, pkg)
					break
				}
			}
			return true
		}, nil)
		decls := map[types.Object][]any{}
		pkgIDs := map[*packages.Package]string{}
		for _, pkg := range project {
			if len(pkg.Errors) > 0 || pkg.IllTyped {
				diagnostics["Some Go packages have compiler errors or missing offline dependencies."] = true
				for _, filename := range pkg.GoFiles {
					if file := relative(filename); file != "" {
						out.FileSkips = append(out.FileSkips, []any{file, "unsupported"})
					}
				}
				for _, issue := range pkg.Errors {
					if issue.Kind != packages.ParseError {
						continue
					}
					for _, filename := range pkg.GoFiles {
						if strings.HasPrefix(issue.Pos, filename+":") && relative(filename) != "" {
							out.FileSkips = append(out.FileSkips, []any{relative(filename), "parse-error"})
						}
					}
				}
			}
			if pkg.TypesInfo == nil {
				continue
			}
			for _, tree := range pkg.Syntax {
				filename := fset.PositionFor(tree.Pos(), false).Filename
				rel := projectFile(filename)
				if rel == "" {
					continue
				}
				bytes, err := os.ReadFile(filename)
				if err != nil {
					continue
				}
				sources[filename] = bytes
				moduleRoot := directory
				if pkg.Module != nil {
					moduleRoot = pkg.Module.Dir
					if pkg.Module.Replace != nil && pkg.Module.Replace.Dir != "" {
						moduleRoot = pkg.Module.Replace.Dir
					}
				}
				if relative(moduleRoot) != "" {
					key, _ := json.Marshal([]string{relative(moduleRoot), pkg.PkgPath})
					pkgIDs[pkg] = string(key)
				}
				for _, declaration := range tree.Decls {
					function, ok := declaration.(*ast.FuncDecl)
					if !ok || function.Body == nil {
						continue
					}
					if object, ok := pkg.TypesInfo.Defs[function.Name].(*types.Func); ok {
						decls[object.Origin()] = location(function.Pos(), function.End())
					}
				}
			}
		}
		for _, pkg := range project {
			// A dependency may be visited again from its own module with a different type universe.
			id := pkgIDs[pkg]
			if id == "" || seen[id] || pkg.TypesInfo == nil {
				continue
			}
			seen[id] = true
			var packageFiles []string
			for _, tree := range pkg.Syntax {
				if file := projectFile(fset.PositionFor(tree.Pos(), false).Filename); file != "" {
					packageFiles = append(packageFiles, file)
				}
			}
			sort.Strings(packageFiles)
			out.Packages = append(out.Packages, []any{id, pkg.PkgPath, packageFiles})
			configuration := workspaces[directory]
			moduleFile := ""
			if pkg.Module != nil {
				moduleFile = pkg.Module.GoMod
				if pkg.Module.Replace != nil && pkg.Module.Replace.GoMod != "" {
					moduleFile = pkg.Module.Replace.GoMod
				}
			}
			if configuration == "" && pkg.Module != nil {
				configuration = moduleFile
			}
			for _, tree := range pkg.Syntax {
				file := projectFile(fset.PositionFor(tree.Pos(), false).Filename)
				if file == "" {
					continue
				}
				out.Files = append(out.Files, []any{file, "go"})
				if pkg.IllTyped || len(pkg.Errors) > 0 {
					found := false
					ast.Inspect(tree, func(node ast.Node) bool {
						if expression, ok := node.(ast.Expr); ok {
							found = found || pkg.TypesInfo.Types[expression].Type != nil
						}
						if ident, ok := node.(*ast.Ident); ok {
							found = found || pkg.TypesInfo.Uses[ident] != nil || pkg.TypesInfo.Defs[ident] != nil
						}
						return !found
					})
					if found {
						partial[file] = true
					}
				}
				for _, spec := range tree.Imports {
					name, _ := strconv.Unquote(spec.Path.Value)
					dependency := pkg.Imports[name]
					if target := pkgIDs[dependency]; target != "" {
						out.Dependencies = append(out.Dependencies, []any{location(spec.Pos(), spec.End()), target, "package", relative(configuration)})
					} else if name != "" && name != "C" {
						missing := dependency == nil || (len(dependency.GoFiles) == 0 && len(dependency.Errors) > 0)
						packageName := ""
						if dependency != nil && dependency.Module != nil {
							if relative(dependency.Module.Dir) == "" && (dependency.Module.Replace == nil || dependency.Module.Replace.Version != "") {
								packageName = dependency.Module.Path
							}
						} else if missing && relative(moduleFile) != "" {
							for _, module := range declaredModules(moduleFile) {
								if name == module || strings.HasPrefix(name, module+"/") {
									packageName = module
									break
								}
							}
						}
						at := location(spec.Pos(), spec.End())
						if packageName != "" {
							out.ExternalImports = append(out.ExternalImports, []any{at, name, packageName})
						}
						if missing {
							out.DependencyIssues = append(out.DependencyIssues, []any{at, name, "import",
								"Go could not load this package with the available module configuration and offline dependencies."})
						}
					}
				}
				for _, declaration := range tree.Decls {
					function, ok := declaration.(*ast.FuncDecl)
					if !ok || function.Body == nil {
						continue
					}
					kind, name := "function", function.Name.Name
					if function.Recv != nil {
						kind = "method"
						if object, ok := pkg.TypesInfo.Defs[function.Name].(*types.Func); ok {
							if signature := object.Signature(); signature.Recv() != nil {
								name = types.TypeString(signature.Recv().Type(), func(*types.Package) string { return "" }) + "." + name
							}
						}
					}
					caller := location(function.Pos(), function.End())
					out.Callables = append(out.Callables, []any{caller, name, kind})
					if tree.Name.Name == "main" && name == "main" && function.Recv == nil && !pkg.IllTyped &&
						function.Type.TypeParams == nil && function.Type.Params.NumFields() == 0 &&
						function.Type.Results.NumFields() == 0 && !strings.HasSuffix(file, "_test.go") {
						out.EntryPoints = append(out.EntryPoints, file)
					}
					ast.Inspect(function.Body, func(node ast.Node) bool {
						if _, nested := node.(*ast.FuncLit); nested {
							return false
						}
						call, ok := node.(*ast.CallExpr)
						if !ok {
							return true
						}
						target := called(pkg.TypesInfo, call.Fun)
						value := pkg.TypesInfo.Types[call.Fun]
						position := fset.PositionFor(call.Pos(), false)
						site := file + ":" + strconv.Itoa(position.Offset)
						if !seenCalls[site] && !value.IsBuiltin() && !value.IsType() {
							seenCalls[site] = true
							out.CallSites.Total++
							if target != nil {
								out.CallSites.Resolved++
							}
						}
						at := location(call.Pos(), call.End())
						if target != nil && decls[target.Origin()] != nil && !pkg.IllTyped {
							out.Calls = append(out.Calls, []any{at, caller, decls[target.Origin()], "call"})
						} else if target == nil {
							if !value.IsBuiltin() && !value.IsType() {
								out.Calls = append(out.Calls, []any{at, caller, nil, "call", "Go could not establish a concrete static call target."})
							}
						}
						return true
					})
				}
			}
		}
	}
	for message := range diagnostics {
		out.Diagnostics = append(out.Diagnostics, message)
	}
	for file := range partial {
		out.PartialTypeFiles = append(out.PartialTypeFiles, file)
	}
	sort.Strings(out.PartialTypeFiles)
	sort.Strings(out.Diagnostics)
	if err := json.NewEncoder(os.Stdout).Encode(out); err != nil {
		os.Exit(1)
	}
}

func called(info *types.Info, expression ast.Expr) *types.Func {
	switch expr := ast.Unparen(expression).(type) {
	case *ast.Ident:
		value, _ := info.Uses[expr].(*types.Func)
		return value
	case *ast.SelectorExpr:
		if selection := info.Selections[expr]; selection != nil {
			if types.IsInterface(selection.Recv()) {
				return nil
			}
			value, _ := selection.Obj().(*types.Func)
			if value != nil && value.Signature().Recv() != nil && types.IsInterface(value.Signature().Recv().Type()) {
				return nil
			}
			return value
		}
		value, _ := info.Uses[expr.Sel].(*types.Func)
		return value
	case *ast.IndexExpr:
		if isInstantiation(info, expr.X) {
			return called(info, expr.X)
		}
	case *ast.IndexListExpr:
		if isInstantiation(info, expr.X) {
			return called(info, expr.X)
		}
	}
	return nil
}

func isInstantiation(info *types.Info, expression ast.Expr) bool {
	if selector, ok := expression.(*ast.SelectorExpr); ok {
		expression = selector.Sel
	}
	identifier, ok := expression.(*ast.Ident)
	if !ok {
		return false
	}
	_, exists := info.Instances[identifier]
	return exists
}
