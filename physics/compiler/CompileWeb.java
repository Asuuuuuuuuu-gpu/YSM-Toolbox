import java.io.File;
import org.teavm.backend.javascript.JSModuleType;
import org.teavm.tooling.*;

public final class CompileWeb {
    public static void main(String[] args) throws Exception {
        var file = new File(args[0]);
        var log = new ConsoleTeaVMToolLog(false);
        var tool = new TeaVMTool();
        tool.setLog(log);
        tool.setTargetType(TeaVMTargetType.JAVASCRIPT);
        tool.setMainClass(args.length > 1 ? args[1] : "PortableCompiler");
        tool.setTargetDirectory(file.getParentFile());
        tool.setTargetFileName(file.getName());
        tool.setJsModuleType(JSModuleType.ES2015);
        tool.setStrict(true);
        tool.setObfuscated(true);
        tool.setClassLoader(CompileWeb.class.getClassLoader());
        tool.generate();
        TeaVMProblemRenderer.describeProblems(tool.getDependencyInfo().getCallGraph(), tool.getProblemProvider(), log);
        if (!tool.getProblemProvider().getSevereProblems().isEmpty())
            throw new IllegalStateException("Unable to build " + file.getName());
    }
}
