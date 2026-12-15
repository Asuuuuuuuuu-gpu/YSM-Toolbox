package vibeview.web;

import org.teavm.model.ClassHolderTransformer;
import org.teavm.model.MethodReference;
import org.teavm.model.Variable;
import org.teavm.model.instructions.BinaryInstruction;
import org.teavm.model.instructions.BinaryOperation;
import org.teavm.model.instructions.CastNumberInstruction;
import org.teavm.model.instructions.InvocationType;
import org.teavm.model.instructions.InvokeInstruction;
import org.teavm.model.instructions.NumericOperandType;
import org.teavm.vm.spi.TeaVMHost;
import org.teavm.vm.spi.TeaVMPlugin;

/** JavaScript's normal arithmetic keeps 53 bits until the next store.
 * Round at the same boundaries as bytecode in the geometry and physics
 * compilers, where a one-ULP difference changes packed model data. */
public final class DecimalPlugin implements TeaVMPlugin {
    public void install(TeaVMHost host) {
        var parse = new MethodReference(Float.class, "parseFloat", String.class, float.class);
        var rounded = new MethodReference(Decimal.class.getName(), parse.getDescriptor());
        var round = new MethodReference(Decimal.class, "roundFloat", float.class, float.class);
        host.add((ClassHolderTransformer)(cls, context) -> {
            String name = cls.getName();
            boolean arithmetic = name.startsWith("org.joml.")
                || name.startsWith("com.elfmcys.ysm.format.parser.GeoBuilder")
                || name.startsWith("com.elfmcys.ysm.format.parser.Physics")
                || name.startsWith("com.elfmcys.ysm.format.schema.model.physics.");
            if (!arithmetic && !name.startsWith("com.elfmcys.ysm.expression.frontend.")
                && !name.startsWith("com.elfmcys.ysm.format.parser.pojo.")
                && !name.equals("com.google.gson.internal.LazilyParsedNumber")) return;
            for (var method : cls.getMethods()) {
                if (!method.hasProgram()) continue;
                for (var block : method.getProgram().getBasicBlocks()) {
                    for (var instruction : block) {
                        if (instruction instanceof InvokeInstruction call && parse.equals(call.getMethod()))
                            call.setMethod(rounded);
                        if (!arithmetic) continue;
                        Variable result, intermediate;
                        var program = method.getProgram();
                        if (instruction instanceof BinaryInstruction op && op.getOperandType() == NumericOperandType.FLOAT) {
                            // Comparisons take floats but produce an integer.
                            if (op.getOperation() == BinaryOperation.COMPARE_GREATER
                                    || op.getOperation() == BinaryOperation.COMPARE_LESS) continue;
                            result = op.getReceiver();
                            intermediate = program.createVariable();
                            op.setReceiver(intermediate);
                        } else if (instruction instanceof CastNumberInstruction cast && cast.getTargetType() == NumericOperandType.FLOAT) {
                            result = cast.getReceiver();
                            intermediate = program.createVariable();
                            cast.setReceiver(intermediate);
                        } else continue;
                        var call = new InvokeInstruction();
                        call.setMethod(round);
                        call.setType(InvocationType.SPECIAL);
                        call.setArguments(intermediate);
                        call.setReceiver(result);
                        call.setLocation(instruction.getLocation());
                        instruction.insertNext(call);
                    }
                }
            }
        });
    }
}
