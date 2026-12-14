import com.github.javaparser.*;
import com.github.javaparser.ast.*;
import com.github.javaparser.ast.body.*;
import com.github.javaparser.ast.expr.*;
import com.github.javaparser.ast.stmt.ExplicitConstructorInvocationStmt;
import com.github.javaparser.ast.type.ClassOrInterfaceType;
import com.github.javaparser.resolution.declarations.*;
import com.github.javaparser.resolution.TypeSolver;
import com.github.javaparser.resolution.model.SymbolReference;
import com.github.javaparser.symbolsolver.JavaSymbolSolver;
import com.github.javaparser.symbolsolver.javaparsermodel.JavaParserFacade;
import com.github.javaparser.symbolsolver.resolution.typesolvers.*;
import com.google.gson.Gson;
import com.sun.source.tree.*;
import com.sun.source.util.JavacTask;
import com.sun.source.util.TreeScanner;
import com.sun.source.util.Trees;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import javax.tools.Diagnostic;
import javax.tools.JavaFileObject;
import javax.tools.SimpleJavaFileObject;
import javax.tools.ToolProvider;
import org.w3c.dom.Element;
import org.xml.sax.helpers.DefaultHandler;

public final class Analyze {
    private final Path root;
    private final List<List<?>> files = new ArrayList<>(), fileSkips = new ArrayList<>(), callables = new ArrayList<>(),
        dependencies = new ArrayList<>(), dependencyIssues = new ArrayList<>(), externalImports = new ArrayList<>(), calls = new ArrayList<>();
    private final Set<String> diagnostics = new TreeSet<>();
    private final Map<String, Integer> methods = new HashMap<>();
    private final Set<String> indexedCallables = new HashSet<>();
    private final Set<String> ambiguousTypes = new HashSet<>();
    private final Map<String, String> sourceConfigurations = new HashMap<>();
    private final ReflectionTypeSolver jdkTypes = new ReflectionTypeSolver(true);
    private CombinedTypeSolver solver;
    private static final Gson JSON = new Gson();

    Analyze(Path root) { this.root = root; }

    private String relative(Node node) {
        return node.findCompilationUnit().flatMap(CompilationUnit::getStorage).map(storage -> {
            Path file = storage.getPath().toAbsolutePath().normalize();
            return file.startsWith(root) ? root.relativize(file).toString().replace('\\', '/') : null;
        }).orElse(null);
    }

    private List<?> location(Node node) {
        String file = relative(node);
        return file == null ? null : node.getRange().map(range -> List.of(file, range.begin.line - 1,
            range.begin.column - 1, range.end.line - 1, range.end.column)).orElse(null);
    }

    private void dependency(Node at, Node target, String kind) {
        List<?> source = location(at);
        String supplier = relative(target);
        if (source != null && supplier != null && !source.get(0).equals(supplier) && !ambiguous(target)) {
            dependencies.add(List.of(source, supplier, kind, sourceConfigurations.getOrDefault(source.get(0), "")));
        }
    }

    private boolean ambiguous(Node node) {
        Optional<TypeDeclaration> owner = node instanceof TypeDeclaration<?> type ? Optional.of(type)
            : node.findAncestor(TypeDeclaration.class);
        return owner.flatMap(TypeDeclaration::getFullyQualifiedName).filter(ambiguousTypes::contains).isPresent();
    }

    private boolean isEntryPoint(MethodDeclaration method) {
        if (!method.getNameAsString().equals("main") || !method.isPublic() || !method.isStatic()
            || !method.getType().isVoidType() || method.getBody().isEmpty() || method.getParameters().size() != 1
            || ambiguous(method)) return false;
        var parameter = method.getParameter(0);
        try {
            return parameter.getType().resolve().describe().equals(parameter.isVarArgs() ? "java.lang.String" : "java.lang.String[]");
        } catch (RuntimeException unresolved) {
            return false;
        }
    }

    private List<?> caller(Node node) {
        for (Node parent = node.getParentNode().orElse(null); parent != null; parent = parent.getParentNode().orElse(null)) {
            if (parent instanceof LambdaExpr) return null;
            if (parent instanceof CallableDeclaration<?>) return location(parent);
            if (parent instanceof TypeDeclaration<?> || parent instanceof InitializerDeclaration) return null;
        }
        return null;
    }

    private boolean insideLambda(Node node) {
        for (Node parent = node.getParentNode().orElse(null); parent != null; parent = parent.getParentNode().orElse(null)) {
            if (parent instanceof LambdaExpr) return true;
            if (parent instanceof CallableDeclaration<?> || parent instanceof TypeDeclaration<?>) return false;
        }
        return false;
    }

    private void invocation(Node at, ResolvedMethodLikeDeclaration resolved, boolean nonvirtual) {
        List<?> loc = location(at);
        if (loc == null) return;
        Optional<Node> target = resolved.toAst();
        String kind = resolved instanceof ResolvedConstructorDeclaration ? "construct" : "call";
        if (target.isEmpty() || location(target.get()) == null) return;
        Node declaration = target.get();
        if (ambiguous(declaration)) {
            unresolved(at, kind);
            return;
        }
        dependency(at, declaration, "reference");
        List<?> destination = location(declaration);
        if (declaration instanceof MethodDeclaration method) {
            boolean finalClass = method.findAncestor(ClassOrInterfaceDeclaration.class)
                .map(ClassOrInterfaceDeclaration::isFinal).orElse(false);
            nonvirtual |= method.isStatic() || method.isPrivate() || method.isFinal() || finalClass;
            if (!nonvirtual || method.getBody().isEmpty()) {
                calls.add(Arrays.asList(loc, caller(at), null, kind, "Java resolved a declaration with potentially virtual dispatch.", destination));
                return;
            }
        }
        if (insideLambda(at) || !(declaration instanceof CallableDeclaration<?> callable)) return;
        calls.add(Arrays.asList(loc, caller(at), destination, kind, null, null,
            methods.getOrDefault(qualified(callable), 0) > 1 ? destination : null));
    }

    private static String qualified(CallableDeclaration<?> declaration) {
        return declaration.findAncestor(TypeDeclaration.class)
            .flatMap(TypeDeclaration::getFullyQualifiedName).map(owner -> owner + ".").orElse("") + declaration.getNameAsString();
    }

    private void unresolved(Node node, String kind) {
        List<?> loc = location(node);
        if (loc != null) calls.add(Arrays.asList(loc, caller(node), null, kind, "Java symbol resolution is incomplete for this call."));
    }

    private void inspect(CompilationUnit unit) {
        for (ImportDeclaration imported : unit.getImports()) {
            if (imported.isAsterisk() && !imported.isStatic()) continue;
            String target = imported.getNameAsString();
            if (imported.isStatic() && !imported.isAsterisk()) target = imported.getName().getQualifier().orElseThrow().asString();
            try {
                var resolved = solver.solveType(target);
                var declaration = resolved.toAst();
                if (declaration.isPresent()) dependency(imported, declaration.get(), "import");
                else if (!jdkTypes.tryToSolveType(target).isSolved() && !resolved.getPackageName().isEmpty()) {
                    List<?> at = location(imported);
                    if (at != null) externalImports.add(List.of(at, imported.getNameAsString(), resolved.getPackageName()));
                }
            } catch (RuntimeException error) {
                diagnostics.add("Some Java imports require additional source roots or classpath entries.");
                fileSkips.add(List.of(relative(unit), "unsupported"));
                List<?> at = location(imported);
                if (at != null) dependencyIssues.add(List.of(at, imported.getNameAsString(), "import",
                    "Java could not resolve this import from project source, JDK types, or the configured classpath."));
            }
        }
        var nodes = new Node.PreOrderIterator(unit);
        while (nodes.hasNext()) {
            var node = nodes.next();
            try {
                switch (node) {
                    case ClassOrInterfaceType type -> {
                        var resolved = type.resolve();
                        if (resolved.isReferenceType()) resolved.asReferenceType().getTypeDeclaration()
                            .flatMap(ResolvedReferenceTypeDeclaration::toAst).ifPresent(target -> dependency(type, target, "reference"));
                    }
                    case MethodCallExpr call -> invocation(call, call.resolve(), call.getScope().filter(Expression::isSuperExpr).isPresent());
                    case ObjectCreationExpr call -> invocation(call, call.resolve(), true);
                    case ExplicitConstructorInvocationStmt call -> invocation(call, call.resolve(), true);
                    default -> {}
                }
            } catch (RuntimeException error) {
                switch (node) {
                    case ClassOrInterfaceType ignored -> {
                        diagnostics.add("Some Java types require additional source roots or classpath entries.");
                        fileSkips.add(List.of(relative(unit), "unsupported"));
                    }
                    case MethodCallExpr call -> unresolved(call, "call");
                    case ObjectCreationExpr call -> unresolved(call, "construct");
                    case ExplicitConstructorInvocationStmt call -> unresolved(call, "construct");
                    default -> {}
                }
            }
        }
    }

    private record Build(Path file, List<Path> roots) {}

    private static final Set<String> BUILD_FILES = Set.of("pom.xml", "build.gradle", "build.gradle.kts");
    private static final Pattern GRADLE_SOURCE_DIR = Pattern.compile(
        "(?m)^\\h*sourceSets\\.(main|test)\\.java\\.(srcDir|srcDirs|setSrcDirs)\\b\\h*(=)?\\h*([^\\r\\n]+)");
    private static final Pattern GRADLE_PATH = Pattern.compile("(['\"])([^'\"]+)\\1");

    private static Element child(Element parent, String name) {
        if (parent == null) return null;
        for (var item = parent.getFirstChild(); item != null; item = item.getNextSibling()) {
            if (item instanceof Element element && name.equals(element.getLocalName())) return element;
        }
        return null;
    }

    private Path sourceRoot(Path metadata, String directory) {
        Path module = metadata.getParent();
        String literal = directory.strip().replace("${project.basedir}", module.toString()).replace("${basedir}", module.toString());
        if (!literal.isEmpty() && !literal.contains("$") && !literal.contains("\\")) {
            Path candidate = module.resolve(literal).normalize();
            if (candidate.startsWith(module)) return candidate;
        }
        diagnostics.add("Java ignored an unsupported source directory in " + root.relativize(metadata) + ".");
        return null;
    }

    private Build readBuild(Path metadata) {
        Path module = metadata.getParent();
        List<Path> main = new ArrayList<>(List.of(module.resolve("src/main/java")));
        List<Path> test = new ArrayList<>(List.of(module.resolve("src/test/java")));
        boolean configured = false;
        try {
            if (Files.size(metadata) > 1024 * 1024) {
                diagnostics.add("Java build configuration exceeded the size limit: " + root.relativize(metadata) + ".");
                return new Build(metadata, List.of());
            }
            if (metadata.getFileName().toString().equals("pom.xml")) {
                var factory = DocumentBuilderFactory.newInstance();
                factory.setNamespaceAware(true);
                factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
                factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_DTD, "");
                factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_SCHEMA, "");
                var parser = factory.newDocumentBuilder();
                parser.setErrorHandler(new DefaultHandler());
                Element build = child(parser.parse(metadata.toFile()).getDocumentElement(), "build");
                for (String element : List.of("sourceDirectory", "testSourceDirectory")) {
                    Element declared = child(build, element);
                    if (declared == null) continue;
                    Path directory = sourceRoot(metadata, declared.getTextContent());
                    if (directory == null) continue;
                    List<Path> roots = element.equals("sourceDirectory") ? main : test;
                    roots.clear();
                    roots.add(directory);
                    configured = true;
                }
            } else {
                // Read literal source directories only. Executing the Gradle DSL is outside this analyzer.
                String script = Files.readString(metadata).replaceAll("(?s)/\\*.*?\\*/|'''.*?'''|\"\"\".*?\"\"\"", " ");
                var matches = GRADLE_SOURCE_DIR.matcher(script);
                while (matches.find()) {
                    String arguments = matches.group(4).strip().replaceFirst(";\\h*$", "").strip();
                    if (arguments.startsWith("(") && arguments.endsWith(")")) arguments = arguments.substring(1, arguments.length() - 1).strip();
                    if (arguments.startsWith("listOf(") && arguments.endsWith(")")) arguments = arguments.substring(7, arguments.length() - 1);
                    if (arguments.startsWith("[") && arguments.endsWith("]")) arguments = arguments.substring(1, arguments.length() - 1);
                    List<Path> found = new ArrayList<>();
                    for (String argument : arguments.split(",")) {
                        var literal = GRADLE_PATH.matcher(argument.strip());
                        if (!literal.matches()) { found.clear(); break; }
                        Path directory = sourceRoot(metadata, literal.group(2));
                        if (directory == null) { found.clear(); break; }
                        found.add(directory);
                    }
                    if (found.isEmpty()) continue;
                    List<Path> roots = "test".equals(matches.group(1)) ? test : main;
                    if (matches.group(3) != null || matches.group(2).equals("setSrcDirs")) roots.clear();
                    roots.addAll(found);
                    configured = true;
                }
            }
        } catch (Exception error) {
            diagnostics.add("Java could not read build configuration " + root.relativize(metadata) + ".");
            return new Build(metadata, List.of());
        }
        return new Build(metadata, configured ? Stream.concat(main.stream(), test.stream()).distinct().toList() : List.of());
    }

    private record ImportSite(List<?> at, String name, boolean wildcard, boolean isStatic) {}
    private record Unit(Path path, String packageName, List<ImportSite> imports, Set<String> typeNames) {}

    private static JavaParser parser() {
        return new JavaParser(new ParserConfiguration().setLanguageLevel(ParserConfiguration.LanguageLevel.JAVA_21)
            .setAttributeComments(false));
    }

    private static CompilationUnit parse(JavaParser parser, Path path) throws java.io.IOException {
        var parsed = parser.parse(Files.readString(path));
        if (!parsed.isSuccessful() || parsed.getResult().isEmpty()) return null;
        return parsed.getResult().get().setStorage(path);
    }

    private String localType(Map<String, Set<String>> definitions, String name, String consumer) {
        Set<String> candidates = definitions.getOrDefault(name, Set.of());
        if (candidates.size() == 1) return candidates.iterator().next();
        String configuration = sourceConfigurations.get(consumer);
        if (configuration == null) return null;
        var local = candidates.stream().filter(file -> configuration.equals(sourceConfigurations.get(file))).limit(2).toList();
        return local.size() == 1 ? local.getFirst() : null;
    }

    private void structuralImports(Unit unit, Map<String, Set<String>> definitions) {
        String consumer = root.relativize(unit.path()).toString();
        String configuration = sourceConfigurations.getOrDefault(consumer, "");
        Map<String, Set<String>> wildcardTargets = new HashMap<>();
        Set<String> explicit = new HashSet<>();
        for (var site : unit.imports()) if (!site.wildcard() && !site.isStatic()) {
            explicit.add(site.name().substring(site.name().lastIndexOf('.') + 1));
        }
        for (var site : unit.imports()) {
            if (site.wildcard() && !site.isStatic()) {
                for (String name : unit.typeNames()) {
                    if (explicit.contains(name) || localType(definitions, unit.packageName() + "." + name, consumer) != null) continue;
                    String supplier = localType(definitions, site.name() + "." + name, consumer);
                    if (supplier != null) wildcardTargets.computeIfAbsent(name, ignored -> new HashSet<>()).add(supplier);
                }
            }
        }
        for (var site : unit.imports()) {
            if (site.wildcard() && !site.isStatic()) {
                for (String name : unit.typeNames()) {
                    String supplier = localType(definitions, site.name() + "." + name, consumer);
                    if (supplier != null && !supplier.equals(consumer) && wildcardTargets.getOrDefault(name, Set.of()).size() == 1) {
                        dependencies.add(List.of(site.at(), supplier, "reference", configuration));
                    }
                }
            } else {
                String name = site.name();
                if (site.isStatic() && !site.wildcard()) name = name.substring(0, name.lastIndexOf('.'));
                String supplier = localType(definitions, name, consumer);
                if (supplier != null && !supplier.equals(consumer)) {
                    dependencies.add(List.of(site.at(), supplier, "import", configuration));
                }
            }
        }
    }

    private List<Unit> parseStructure(List<Path> paths, Map<String, Set<String>> owners) throws java.io.IOException {
        var compiler = ToolProvider.getSystemJavaCompiler();
        var units = new ArrayList<Unit>();
        var readers = Executors.newFixedThreadPool(8, Thread.ofPlatform().daemon().factory());
        try (var manager = compiler.getStandardFileManager(null, Locale.ROOT, java.nio.charset.StandardCharsets.UTF_8)) {
            for (int start = 0; start < paths.size(); start += 64) {
                var errors = new HashSet<Path>();
                var batch = paths.subList(start, Math.min(paths.size(), start + 64));
                var inputs = new ArrayList<Future<JavaFileObject>>();
                for (Path path : batch) inputs.add(readers.submit(() -> {
                    String source = Files.readString(path);
                    return new SimpleJavaFileObject(path.toUri(), JavaFileObject.Kind.SOURCE) {
                        @Override public CharSequence getCharContent(boolean ignoreEncodingErrors) { return source; }
                    };
                }));
                var sources = new ArrayList<JavaFileObject>();
                try {
                    for (int i = 0; i < batch.size(); i++) {
                        try { sources.add(inputs.get(i).get()); }
                        catch (ExecutionException unreadable) {
                            diagnostics.add("Some Java source files could not be read.");
                            fileSkips.add(List.of(root.relativize(batch.get(i)).toString(), "parse-error"));
                        }
                    }
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    throw new java.io.IOException(interrupted);
                }
                if (sources.isEmpty()) continue;
                var task = (JavacTask) compiler.getTask(null, manager, issue -> {
                    if (issue.getKind() == Diagnostic.Kind.ERROR && issue.getSource() != null) {
                        errors.add(Path.of(issue.getSource().toUri()));
                    }
                }, List.of("-proc:none"), null, sources);
                var trees = task.parse();
                var positions = Trees.instance(task).getSourcePositions();
                for (var tree : trees) {
                    Path path = Path.of(tree.getSourceFile().toUri());
                    String file = root.relativize(path).toString();
                    if (errors.contains(path)) {
                        diagnostics.add("Some Java source files could not be parsed.");
                        fileSkips.add(List.of(file, "parse-error"));
                        continue;
                    }
                    String packageName = tree.getPackageName() == null ? "" : tree.getPackageName().toString();
                    var sites = new ArrayList<ImportSite>();
                    for (var imported : tree.getImports()) {
                        long from = positions.getStartPosition(tree, imported), to = positions.getEndPosition(tree, imported);
                        if (from < 0 || to < 0) continue;
                        var lines = tree.getLineMap();
                        long first = lines.getLineNumber(from), last = lines.getLineNumber(to);
                        String name = imported.getQualifiedIdentifier().toString();
                        boolean wildcard = name.endsWith(".*");
                        var at = List.of(file, first - 1, from - lines.getStartPosition(first), last - 1, to - lines.getStartPosition(last));
                        sites.add(new ImportSite(at, wildcard ? name.substring(0, name.length() - 2) : name, wildcard, imported.isStatic()));
                    }
                    var names = new TreeSet<String>();
                    boolean collectNames = sites.stream().anyMatch(site -> site.wildcard() && !site.isStatic());
                    new TreeScanner<Void, String>() {
                        @Override public Void visitClass(ClassTree type, String owner) {
                            if (owner == null || type.getSimpleName().isEmpty()) return super.visitClass(type, null);
                            String qualified = owner.isEmpty() ? type.getSimpleName().toString() : owner + "." + type.getSimpleName();
                            owners.computeIfAbsent(qualified, ignored -> new LinkedHashSet<>()).add(file);
                            return super.visitClass(type, qualified);
                        }
                        @Override public Void visitMethod(MethodTree method, String owner) {
                            if (owner != null) {
                                String name = method.getName().toString();
                                if (name.equals("<init>")) name = owner.substring(owner.lastIndexOf('.') + 1);
                                methods.merge(owner + "." + name, 1, Integer::sum);
                            }
                            return super.visitMethod(method, null);
                        }
                        @Override public Void visitIdentifier(IdentifierTree name, String owner) {
                            if (collectNames) names.add(name.getName().toString());
                            return null;
                        }
                    }.scan(tree.getTypeDecls(), packageName);
                    files.add(List.of(file, "java"));
                    units.add(new Unit(path, packageName, sites, names));
                }
            }
        } finally { readers.shutdownNow(); }
        return units;
    }

    private final class ProjectTypes implements TypeSolver {
        private final Map<String, Path> definitions;
        private final Map<Path, CompilationUnit> units = new HashMap<>();
        private final JavaParser parser = Analyze.parser();
        private TypeSolver parent;

        ProjectTypes(Map<String, Path> definitions) { this.definitions = definitions; }
        public TypeSolver getParent() { return parent; }
        public void setParent(TypeSolver parent) { this.parent = parent; }

        CompilationUnit unit(Path path) {
            return units.computeIfAbsent(path, file -> {
                try {
                    var unit = parse(parser, file);
                    if (unit != null) {
                        new JavaSymbolSolver(solver).inject(unit);
                        if (indexedCallables.add(relative(unit))) for (var declaration : unit.findAll(CallableDeclaration.class)) {
                            List<?> at = location(declaration);
                            if (at == null) continue;
                            String kind = declaration instanceof ConstructorDeclaration ? "constructor"
                                : declaration instanceof MethodDeclaration method && method.isStatic() ? "static-method" : "method";
                            callables.add(List.of(at, qualified(declaration), kind));
                        }
                    }
                    return unit;
                } catch (java.io.IOException unreadable) { return null; }
            });
        }

        public SymbolReference<ResolvedReferenceTypeDeclaration> tryToSolveType(String name) {
            Path path = definitions.get(name);
            if (path != null) {
                CompilationUnit unit = unit(path);
                if (unit != null) {
                    var type = unit.findFirst(TypeDeclaration.class, node -> node.getFullyQualifiedName().filter(name::equals).isPresent());
                    if (type.isPresent()) return SymbolReference.solved(JavaParserFacade.get(solver).getTypeDeclaration(type.get()));
                }
            }
            return SymbolReference.unsolved();
        }
    }

    private static void emit(String frame, Map<String, ?> values) {
        var output = new LinkedHashMap<String, Object>();
        output.put("frame", frame);
        output.putAll(values);
        System.out.println(JSON.toJson(output));
        System.out.flush();
    }

    private static long budget(String name, long fallback, long minimum, long maximum) {
        try { return Math.clamp(Long.parseLong(System.getenv(name)), minimum, maximum); }
        catch (NumberFormatException invalid) { return fallback; }
    }

    Map<String, Object> analyze(boolean checkpoints) throws Exception {
        List<Path> paths;
        try (Stream<Path> stream = Files.find(root, 64, (path, attrs) -> attrs.isRegularFile()
            && (path.toString().endsWith(".java") || BUILD_FILES.contains(path.getFileName().toString())))) {
            paths = stream.filter(path -> {
                for (Path part : root.relativize(path)) {
                    if (Set.of("build", "target", ".gradle", "node_modules").contains(part.toString())) return false;
                }
                return true;
            }).sorted().toList();
        }
        Map<Path, Build> builds = new HashMap<>();
        paths.stream().filter(path -> BUILD_FILES.contains(path.getFileName().toString()))
            .sorted(Comparator.comparing(path -> !path.getFileName().toString().equals("pom.xml")))
            .forEach(file -> builds.computeIfAbsent(file.getParent(), ignored -> readBuild(file)));
        var eligible = new ArrayList<Path>();
        var owners = new TreeMap<String, Set<String>>();
        for (Path path : paths) {
            if (!path.toString().endsWith(".java")) continue;
            Build build = null;
            for (Path directory = path.getParent(); directory != null && directory.startsWith(root); directory = directory.getParent()) {
                build = builds.get(directory);
                if (build != null) break;
            }
            if (build != null) {
                String configurationFile = root.relativize(build.file()).toString();
                if (!build.roots().isEmpty() && build.roots().stream().noneMatch(path::startsWith)) {
                    diagnostics.add("Java skipped source outside the configured roots in " + configurationFile + ".");
                    fileSkips.add(List.of(root.relativize(path).toString(), "excluded"));
                    continue;
                }
                sourceConfigurations.put(root.relativize(path).toString(), configurationFile);
            }
            eligible.add(path);
        }
        var units = parseStructure(eligible, owners);
        var definitions = new HashMap<String, Path>();
        for (var entry : owners.entrySet()) {
            if (entry.getValue().size() != 1) {
                ambiguousTypes.add(entry.getKey());
                diagnostics.add("Multiple source roots define the same Java qualified type name.");
                continue;
            }
            definitions.put(entry.getKey(), root.resolve(entry.getValue().iterator().next()));
        }
        for (Unit unit : units) structuralImports(unit, owners);
        Set<String> entryPoints = new TreeSet<>();
        var result = Map.ofEntries(Map.entry("version", 1), Map.entry("tool", "javaparser 3.27.1"), Map.entry("files", files),
            Map.entry("fileSkips", fileSkips), Map.entry("callables", callables),
            Map.entry("dependencies", dependencies), Map.entry("dependencyIssues", dependencyIssues),
            Map.entry("externalImports", externalImports), Map.entry("calls", calls), Map.entry("diagnostics", diagnostics),
            Map.entry("entryPoints", entryPoints));
        if (checkpoints) {
            emit("structural", result);
            dependencies.clear();
            fileSkips.clear();
            diagnostics.clear();
        }
        units.sort(Comparator.comparing(unit -> ("/" + root.relativize(unit.path())).contains("/src/test/")));
        String stop = semantics(units, definitions, entryPoints, checkpoints);
        if (checkpoints) emit("end", stop == null ? Map.of() : Map.of("stopReason", stop));
        return result;
    }

    private String semantics(List<Unit> units, Map<String, Path> definitions, Set<String> entryPoints, boolean checkpoints)
        throws Exception {
        long maximum = budget("COCKPIT_SEMANTIC_MAX_MS", 30_000, 100, 32_000);
        long minimum = budget("COCKPIT_SEMANTIC_MIN_MS", 16_000, 100, maximum);
        long fileMs = budget("COCKPIT_SEMANTIC_FILE_MS", 4000, 50, 5000);
        long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(Math.min(minimum + units.size() * 100L, maximum));
        int batchSize = units.size() <= 128 ? 128 : 8;
        var executor = Executors.newSingleThreadExecutor(Thread.ofPlatform().daemon().factory());
        Path jars = Path.of("/opt/cockpit/classpath");
        List<Path> classpath = List.of();
        if (Files.isDirectory(jars)) try (var artifacts = Files.list(jars)) {
            classpath = artifacts.filter(path -> path.toString().endsWith(".jar")).sorted().toList();
        }
        try {
            ProjectTypes types = null;
            for (int i = 0; i < units.size(); i++) {
                long remaining = deadline - System.nanoTime();
                if (remaining <= 0) return "deadline";
                if (i % batchSize == 0) {
                    JavaParserFacade.clearInstances();
                    types = new ProjectTypes(definitions);
                    solver = new CombinedTypeSolver(new ReflectionTypeSolver(true), types);
                    for (Path jar : classpath) solver.add(new JarTypeSolver(jar));
                }
                Path path = units.get(i).path();
                var current = types;
                var future = executor.submit(() -> {
                    var unit = current.unit(path);
                    if (unit == null) throw new IllegalStateException("Java could not reparse source for symbol resolution.");
                    inspect(unit);
                    if (unit.findFirst(MethodDeclaration.class, this::isEntryPoint).isPresent()) entryPoints.add(relative(unit));
                });
                try { future.get(Math.min(remaining, TimeUnit.MILLISECONDS.toNanos(fileMs)), TimeUnit.NANOSECONDS); }
                catch (TimeoutException timedOut) { future.cancel(true); return "deadline"; }
                catch (ExecutionException failed) { return failed.getCause() instanceof OutOfMemoryError ? "memory" : "error"; }
                if (checkpoints) {
                    emit("semantic", Map.of("done", root.relativize(path).toString(), "dependencies", dependencies,
                        "fileSkips", fileSkips.stream().distinct().toList(), "dependencyIssues", dependencyIssues,
                        "externalImports", externalImports, "calls", calls, "entryPoints", entryPoints, "diagnostics", diagnostics,
                        "callables", callables));
                    dependencies.clear();
                    fileSkips.clear();
                    dependencyIssues.clear();
                    externalImports.clear();
                    calls.clear();
                    entryPoints.clear();
                    diagnostics.clear();
                    callables.clear();
                }
            }
            return null;
        } finally { executor.shutdownNow(); }
    }

    public static void main(String[] args) throws Exception {
        if (args.length != 1 || Runtime.version().feature() != 21) System.exit(64);
        boolean checkpoints = "1".equals(System.getenv("COCKPIT_NATIVE_STREAM"));
        var result = new Analyze(Path.of(args[0]).toRealPath()).analyze(checkpoints);
        if (!checkpoints) System.out.println(JSON.toJson(result));
    }
}
