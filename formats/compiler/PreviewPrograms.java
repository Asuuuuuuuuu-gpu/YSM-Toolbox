package vibeview.core;

import com.elfmcys.ysm.proto.mixel.common.ProgramProto;
import com.elfmcys.ysm.api.molang.MolangNames;
import com.elfmcys.ysm.expression.EncodedProgramMapper;
import com.elfmcys.ysm.internal.expression.semaweave.program.PortableProgramCodecs;
import com.elfmcys.ysm.internal.expression.semaweave.program.ProgramNode;
import java.util.ArrayDeque;
import java.util.List;
import java.util.Set;

/** Keep the worker on the same decoding and pretty-printing path as Java preview. */
public final class PreviewPrograms {
    private PreviewPrograms() {}
    // Same closure as ModelProgramInventory. Only INSTANCE symbols count:
    // a string literal such as "v.roaming.example" declares nothing.
    public static void collect(ProgramProto program, Set<String> names) throws Exception {
        var nodes = new ArrayDeque<>(EncodedProgramMapper.decode(program, PortableProgramCodecs.v1()).program().roots());
        while (!nodes.isEmpty()) {
            var n = nodes.removeLast();
            if (n instanceof ProgramNode.Symbol s) {
                var ref = s.ref();
                if (ref.domain() == ProgramNode.SymbolDomain.INSTANCE && MolangNames.isReservedRoamingSlot(ref.name()))
                    names.add(MolangNames.roamingMember(ref.name()));
                nodes.addAll(s.arguments());
            } else if (n instanceof ProgramNode.Member m) nodes.add(m.target());
            else if (n instanceof ProgramNode.Index i) { nodes.add(i.target()); nodes.add(i.index()); }
            else if (n instanceof ProgramNode.Unary u) nodes.add(u.operand());
            else if (n instanceof ProgramNode.Binary b) { nodes.add(b.left()); nodes.add(b.right()); }
            else if (n instanceof ProgramNode.Math m) nodes.addAll(m.arguments());
            else if (n instanceof ProgramNode.Coalesce c) { nodes.add(c.left()); nodes.add(c.right()); }
            else if (n instanceof ProgramNode.Conditional c) {
                nodes.add(c.condition()); nodes.add(c.ifTrue()); nodes.add(c.ifFalse());
            } else if (n instanceof ProgramNode.Assignment a) { nodes.add(a.target()); nodes.add(a.value()); }
            else if (n instanceof ProgramNode.Block b) nodes.addAll(b.children());
            else if (n instanceof ProgramNode.Control c) c.value().ifPresent(nodes::add);
            else if (n instanceof ProgramNode.Loop l) { nodes.add(l.count()); nodes.add(l.body()); }
            else if (n instanceof ProgramNode.ForEach f) { nodes.add(f.iterable()); nodes.add(f.body()); }
            else if (n instanceof ProgramNode.WithContext w) { nodes.add(w.subject()); nodes.add(w.body()); }
        }
    }

    public static Object read(ProgramProto program, String use) throws Exception {
        return switch (use) {
            case "instruction" -> PreviewExpression.instructions(List.of(program)).get(0);
            case "function" -> PreviewExpression.function(program);
            default -> PreviewExpression.read(program);
        };
    }
}
