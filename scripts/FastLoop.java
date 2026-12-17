import java.io.*;
import java.net.*;
import java.nio.file.*;
import java.util.*;
import javax.tools.*;
import org.junit.platform.engine.discovery.DiscoverySelectors;
import org.junit.platform.launcher.core.LauncherDiscoveryRequestBuilder;
import org.junit.platform.launcher.core.LauncherFactory;
import org.junit.platform.launcher.listeners.SummaryGeneratingListener;

// Only the compiler and libraries survive between requests. Every run compiles
// the pair into a new directory and loads project code in a new class loader.
class FastLoop {
    public static void main(String[] args) throws Exception {
        var output = System.out;
        System.setOut(new PrintStream(OutputStream.nullOutputStream()));
        var input = new BufferedReader(new InputStreamReader(System.in));
        var compiler = ToolProvider.getSystemJavaCompiler();
        var sources = List.of(args[1], args[2]);
        var base = Path.of(args[3]);
        String request;
        while ((request = input.readLine()) != null) {
            var dir = Path.of(request);
            var errors = new DiagnosticCollector<JavaFileObject>();
            try (var files = compiler.getStandardFileManager(errors, null, null)) {
                var options = List.of("-proc:none", "-parameters", "-d", dir.toString(), "-classpath",
                        base + File.pathSeparator + System.getProperty("java.class.path"));
                if (!compiler.getTask(null, files, errors, options, null, files.getJavaFileObjectsFromStrings(sources)).call()) {
                    var first = errors.getDiagnostics().stream().filter(d -> d.getKind() == Diagnostic.Kind.ERROR).findFirst().orElseThrow();
                    output.println("compile " + Path.of(first.getSource().toUri()).getFileName() + ":" + first.getLineNumber() + " " + first.getCode());
                    continue;
                }
            }
            var thread = Thread.currentThread();
            var parent = thread.getContextClassLoader();
            try (var loader = new URLClassLoader(new URL[]{dir.toUri().toURL(), base.toUri().toURL()}, parent)) {
                thread.setContextClassLoader(loader);
                var listener = new SummaryGeneratingListener();
                var test = Class.forName(args[0], false, loader);
                var plan = LauncherDiscoveryRequestBuilder.request().selectors(DiscoverySelectors.selectClass(test)).build();
                LauncherFactory.create().execute(plan, listener);
                var summary = listener.getSummary();
                if (summary.getTotalFailureCount() > 0) {
                    var error = summary.getFailures().getFirst().getException();
                    var line = Arrays.stream(error.getStackTrace()).filter(f -> f.getClassName().equals(args[0]))
                            .map(f -> f.getFileName() + ":" + f.getLineNumber()).findFirst().orElse("test");
                    output.println("failed " + line + " " + error.getClass().getSimpleName());
                } else {
                    output.println(summary.getTestsSucceededCount() > 0 ? "pass" : "no-tests");
                }
            } finally {
                thread.setContextClassLoader(parent);
            }
        }
    }
}
