import com.github.javaparser.*;
import com.github.javaparser.ast.*;
import com.github.javaparser.ast.body.*;
import com.github.javaparser.ast.expr.*;
import com.github.javaparser.ast.stmt.ExplicitConstructorInvocationStmt;
import com.github.javaparser.ast.type.ClassOrInterfaceType;
import com.github.javaparser.resolution.declarations.*;
import com.github.javaparser.symbolsolver.JavaSymbolSolver;
import com.github.javaparser.symbolsolver.javaparsermodel.JavaParserFacade;
import com.github.javaparser.symbolsolver.resolution.typesolvers.*;
import com.google.gson.Gson;
import java.nio.file.*;
import java.util.*;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import org.w3c.dom.Element;
import org.xml.sax.helpers.DefaultHandler;

public final class Analyze {
    private final Path root;
    private final List<List<?>> files = new ArrayList<>(), fileSkips = new ArrayList<>(), callables = new ArrayList<>(),
        dependencies = new ArrayList<>(), dependencyIssues = new ArrayList<>(), externalImports = new ArrayList<>(), calls = new ArrayList<>();
    private final Set<String> diagnostics = new TreeSet<>();
    private final Map<String, List<List<?>>> methods = new HashMap<>();
    private final Map<Node, List<?>> declarationLocations = new IdentityHashMap<>();
    private final Set<String> ambiguousTypes = new HashSet<>();
    private final Map<String, String> sourceConfigurations = new HashMap<>();
    private final ReflectionTypeSolver jdkTypes = new ReflectionTypeSolver(true);
    private final CombinedTypeSolver solver = new CombinedTypeSolver(jdkTypes);
    private final long deadline = System.nanoTime() + java.time.Duration.ofSeconds(32).toNanos();

    Analyze(Path root) { this.root = root; }

    private String relative(Node node) {
        return node.findCompilationUnit().flatMap(CompilationUnit::getStorage).map(storage -> {
            Path file = storage.getPath().toAbsolutePath().normalize();
            return file.startsWith(root) ? root.relativize(file).toString().replace('\\', '/') : null;
        }).orElse(null);
    }

    private List<?> location(Node node) {
        List<?> indexed = declarationLocations.get(node);
        if (indexed != null) return indexed;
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
        List<List<?>> overloads = methods.getOrDefault(qualified(callable), List.of());
        calls.add(Arrays.asList(loc, caller(at), destination, kind, null, null, overloads.size() > 1 ? destination : null));
    }

    private static String qualified(CallableDeclaration<?> declaration) {
        return declaration.findAncestor(TypeDeclaration.class)
            .flatMap(TypeDeclaration::getFullyQualifiedName).map(owner -> owner + ".").orElse("") + declaration.getNameAsString();
    }

    private void unresolved(Node node, String kind) {
        List<?> loc = location(node);
        if (loc != null) calls.add(Arrays.asList(loc, caller(node), null, kind, "Java symbol resolution is incomplete for this call."));
    }

    private boolean inspect(CompilationUnit unit) {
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
            if (expired()) return false;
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
        return true;
    }

    private boolean expired() {
        if (System.nanoTime() < deadline) return false;
        diagnostics.add("Java symbol resolution reached its analysis budget.");
        return true;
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

    Map<String, Object> analyze() throws Exception {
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
        ParserConfiguration configuration = new ParserConfiguration().setLanguageLevel(ParserConfiguration.LanguageLevel.JAVA_21);
        JavaParser parser = new JavaParser(configuration);
        List<CompilationUnit> units = new ArrayList<>();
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
            ParseResult<CompilationUnit> parsed = parser.parse(path);
            if (!parsed.isSuccessful() || parsed.getResult().isEmpty()) {
                diagnostics.add("Some Java source files could not be parsed.");
                fileSkips.add(List.of(root.relativize(path).toString(), "parse-error"));
                continue;
            }
            var unit = parsed.getResult().get();
            unit.setStorage(path);
            units.add(unit);
        }
        MemoryTypeSolver projectTypes = new MemoryTypeSolver();
        solver.add(projectTypes);
        Path jars = Path.of("/opt/cockpit/classpath");
        if (Files.isDirectory(jars)) try (var artifacts = Files.list(jars)) {
            for (Path jar : artifacts.filter(path -> path.toString().endsWith(".jar")).sorted().toList()) {
                solver.add(new JarTypeSolver(jar));
            }
        }
        JavaSymbolSolver resolver = new JavaSymbolSolver(solver);
        // Reuse the parsed declarations. A disk-based solver can reparse directories on misses.
        Map<String, List<TypeDeclaration<?>>> definitions = new TreeMap<>();
        for (CompilationUnit unit : units) {
            resolver.inject(unit);
            for (TypeDeclaration<?> type : unit.findAll(TypeDeclaration.class)) {
                type.getFullyQualifiedName().ifPresent(name ->
                    definitions.computeIfAbsent(name, ignored -> new ArrayList<>()).add(type));
            }
            files.add(List.of(relative(unit), "java"));
            for (CallableDeclaration<?> declaration : unit.findAll(CallableDeclaration.class)) {
                List<?> at = location(declaration);
                if (at == null) continue;
                declarationLocations.put(declaration, at);
                String kind = declaration instanceof ConstructorDeclaration ? "constructor"
                    : declaration instanceof MethodDeclaration method && method.isStatic() ? "static-method" : "method";
                String name = qualified(declaration);
                callables.add(List.of(at, name, kind));
                methods.computeIfAbsent(name, ignored -> new ArrayList<>()).add(at);
            }
        }
        for (var entry : definitions.entrySet()) {
            if (entry.getValue().size() != 1) {
                ambiguousTypes.add(entry.getKey());
                diagnostics.add("Multiple source roots define the same Java qualified type name.");
                continue;
            }
            try { projectTypes.addDeclaration(entry.getKey(), JavaParserFacade.get(solver).getTypeDeclaration(entry.getValue().getFirst())); }
            catch (RuntimeException ignored) { diagnostics.add("Some Java type declarations could not be indexed for symbol resolution."); }
        }
        units.sort(Comparator.comparing(unit -> relative(unit).contains("/src/test/") || relative(unit).startsWith("src/test/")));
        for (CompilationUnit unit : units) {
            if (expired() || !inspect(unit)) fileSkips.add(List.of(relative(unit), "analysis-budget"));
        }
        Set<String> entryPoints = new TreeSet<>();
        for (CompilationUnit unit : units) {
            if (System.nanoTime() >= deadline) {
                diagnostics.add("Java entry point detection reached its analysis budget.");
                break;
            }
            if (unit.findFirst(MethodDeclaration.class, this::isEntryPoint).isPresent()) entryPoints.add(relative(unit));
        }
        return Map.ofEntries(Map.entry("version", 1), Map.entry("tool", "javaparser 3.27.1"), Map.entry("files", files),
            Map.entry("fileSkips", fileSkips.stream().distinct().toList()), Map.entry("callables", callables),
            Map.entry("dependencies", dependencies), Map.entry("dependencyIssues", dependencyIssues),
            Map.entry("externalImports", externalImports), Map.entry("calls", calls), Map.entry("diagnostics", diagnostics),
            Map.entry("entryPoints", entryPoints));
    }

    public static void main(String[] args) throws Exception {
        if (args.length != 1 || Runtime.version().feature() != 21) System.exit(64);
        System.out.println(new Gson().toJson(new Analyze(Path.of(args[0]).toRealPath()).analyze()));
    }
}
