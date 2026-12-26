package vibeview.core;

import com.elfmcys.ysm.api.molang.MolangNames;
import com.elfmcys.ysm.expression.EncodedProgramMapper;
import com.elfmcys.ysm.internal.expression.semaweave.program.PortableProgramCodecs;
import com.elfmcys.ysm.internal.expression.semaweave.program.ProgramNode;
import com.elfmcys.ysm.proto.mixel.common.ProgramProto;

import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/** Normalizes portable expressions and instruction programs for the source model evaluator. */
final class PreviewExpression {
    private static final Pattern NAME = Pattern.compile("[a-z_][a-z0-9_]*");
    // TeaVM does not support Unicode property classes in a Java regex.
    private static boolean safeText(String text, boolean filter) {
        int limit = filter ? 128 : 256;
        for (int i = 0; i < text.length();) {
            int c = text.codePointAt(i);
            if (--limit < 0) return false;
            if (!Character.isLetterOrDigit(c) && Character.getType(c) != Character.LETTER_NUMBER
                && Character.getType(c) != Character.OTHER_NUMBER && "_ .-".indexOf(c) < 0
                && (filter || ":/#$".indexOf(c) < 0)) return false;
            i += Character.charCount(c);
        }
        return !text.isEmpty();
    }
    private static final Set<String> EQUIPMENT = Set.of("ctrl:armor", "ctrl:hold", "ctrl:use", "ctrl:swing",
        "query:is_item_name_any", "query:equipped_item_any_tag", "query:equipped_item_all_tags", "ysm:equipped_enchantment_level");
    private static final Set<String> BONE_QUERY = Set.of("ysm:bone_rot", "ysm:bone_pos", "ysm:bone_scale", "ysm:bone_pivot_abs");
    private static final Set<String> STRING_ARGUMENTS = Set.of("ysm:perlin_noise", "ctrl:set_animation",
        "ysm:mod_version", "ysm:effect_level", "ysm:play_sound", "ysm:stop_sound", "ysm:bone_color",
        "ysm:bone_glow", "ysm:bone_transparency", "ysm:relative_block_name_any", "ysm:has_any_curios",
        "ysm:has_any_curios_with_all_tags", "ysm:has_any_curios_with_any_tag", "query:relative_block_has_any_tag",
        "query:relative_block_has_all_tags", "query:biome_has_any_tag", "query:biome_has_all_tags", "query:debug_output",
        "ctrl:ride", "query:debug_output_append", "ysm:fx_pulse", "ysm:camera_fx", "ysm:camera_pulse",
        "ysm:bone_bloom", "ysm:bone_distortion");

    static Object read(ProgramProto program) throws Exception {
        return read(program, false, false);
    }

    static Object function(ProgramProto program) throws Exception {
        return read(program, true, true);
    }

    static List<Object> instructions(List<ProgramProto> programs) throws Exception {
        var result = new ArrayList<>(programs.size());
        for (var program : programs) result.add(read(program, true, false));
        return result;
    }

    private static Object read(ProgramProto program, boolean instruction, boolean function) throws Exception {
        if (program.hasSource()) return program.source();
        var decoded = EncodedProgramMapper.decode(program, PortableProgramCodecs.v1());
        var roots = decoded.program().roots();
        var out = new StringBuilder();
        if (instruction || roots.size() > 1) {
            if (statements(roots, out, 0, instruction && !function)) return out.toString();
        } else if (roots.size() == 1) {
            var root = roots.get(0);
            if (root instanceof ProgramNode.Control control
                && control.operator() == ProgramNode.ControlOperator.RETURN && control.value().isPresent()) {
                root = control.value().get();
            }
            // A bone channel may assign and return a value in one expression.
            // Use the same validated assignment targets as nested expressions.
            if (append(root, out, 0)) return out.toString();
        }
        var encoded = decoded.encoded();
        return Map.of("format", encoded.formatId(), "bytecode",
            Base64.getEncoder().encodeToString(encoded.payload().toByteArray()));
    }

    private static boolean statements(List<ProgramNode> roots, StringBuilder out, int depth, boolean skipLabels) {
        for (var root : roots) {
            if (skipLabels && (root instanceof ProgramNode.Unset || root instanceof ProgramNode.StringLiteral)) continue;
            if (root instanceof ProgramNode.Assignment assignment) {
                if (!assignment(assignment, out, depth + 1)) return false;
            } else if (!append(root, out, depth + 1)) return false;
            out.append(';');
        }
        return true;
    }

    private static boolean assignment(ProgramNode.Assignment assign, StringBuilder out, int depth) {
        var target = assign.target() instanceof ProgramNode.Member member ? member.target() : assign.target();
        if (!(target instanceof ProgramNode.Symbol symbol)
            || (symbol.ref().domain() != ProgramNode.SymbolDomain.INSTANCE
                && symbol.ref().domain() != ProgramNode.SymbolDomain.LOCAL)
            || !append(assign.target(), out, depth + 1)) return false;
        out.append('=');
        return append(assign.value(), out, depth + 1);
    }

    private static boolean append(ProgramNode node, StringBuilder out, int depth) {
        if (depth > 96 || out.length() > 131072) return false;
        if (node instanceof ProgramNode.Block block) {
            out.append('{');
            if (!statements(block.children(), out, depth, false)) return false;
            out.append('}');
        } else if (node instanceof ProgramNode.Assignment assign) {
            out.append('(');
            if (!assignment(assign, out, depth + 1)) return false;
            out.append(')');
        } else if (node instanceof ProgramNode.Control control) {
            out.append(control.operator().name().toLowerCase(Locale.ROOT));
            if (control.value().isPresent()) {
                out.append(' ');
                if (!append(control.value().get(), out, depth + 1)) return false;
            }
        } else if (node instanceof ProgramNode.Loop loop) {
            out.append("loop(");
            if (!append(loop.count(), out, depth + 1)) return false;
            out.append(',');
            if (!append(loop.body(), out, depth + 1)) return false;
            out.append(')');
        } else if (node instanceof ProgramNode.ForEach each) {
            if (each.local().domain() != ProgramNode.SymbolDomain.LOCAL
                || !NAME.matcher(each.local().name()).matches()) return false;
            out.append("for_each(t.").append(each.local().name()).append(',');
            if (!append(each.iterable(), out, depth + 1)) return false;
            out.append(',');
            if (!append(each.body(), out, depth + 1)) return false;
            out.append(')');
        } else if (node instanceof ProgramNode.WithContext context) {
            out.append('(');
            if (!append(context.subject(), out, depth + 1)) return false;
            out.append("->");
            if (!append(context.body(), out, depth + 1)) return false;
            out.append(')');
        } else if (node instanceof ProgramNode.Index index) {
            if (!append(index.target(), out, depth + 1)) return false;
            out.append('[');
            if (!append(index.index(), out, depth + 1)) return false;
            out.append(']');
        } else if (node instanceof ProgramNode.StringLiteral literal) {
            var text = literal.value();
            if (text.length() > 8192) return false;
            out.append('\'').append(text.replace("\\", "\\\\").replace("'", "\\'")).append('\'');
        } else if (node instanceof ProgramNode.F32 number && Float.isFinite(number.value())) {
            out.append(Float.toString(number.value()));
        } else if (node instanceof ProgramNode.Bool value) {
            out.append(value.value());
        } else if (node instanceof ProgramNode.Unary unary) {
            out.append(switch (unary.operator()) {
                case POSITIVE -> "(+";
                case NEGATE -> "(-";
                case LOGICAL_NOT -> "(!";
            });
            if (!append(unary.operand(), out, depth + 1)) return false;
            out.append(')');
        } else if (node instanceof ProgramNode.Binary binary) {
            out.append('(');
            if (!append(binary.left(), out, depth + 1)) return false;
            out.append(switch (binary.operator()) {
                case AND -> "&&"; case OR -> "||";
                case LT -> "<"; case LTE -> "<="; case GT -> ">"; case GTE -> ">=";
                case EQ -> "=="; case NEQ -> "!=";
                case ADD -> "+"; case SUB -> "-"; case MUL -> "*"; case DIV -> "/";
            });
            if (!append(binary.right(), out, depth + 1)) return false;
            out.append(')');
        } else if (node instanceof ProgramNode.Unset) {
            out.append("null");
        } else if (node instanceof ProgramNode.Coalesce coalesce) {
            out.append('(');
            if (!append(coalesce.left(), out, depth + 1)) return false;
            out.append("??");
            if (!append(coalesce.right(), out, depth + 1)) return false;
            out.append(')');
        } else if (node instanceof ProgramNode.Conditional branch) {
            out.append('(');
            if (!append(branch.condition(), out, depth + 1)) return false;
            out.append('?');
            if (!append(branch.ifTrue(), out, depth + 1)) return false;
            out.append(':');
            if (!append(branch.ifFalse(), out, depth + 1)) return false;
            out.append(')');
        } else if (node instanceof ProgramNode.Math math) {
            String name = switch (math.operator()) {
                case SIN_DEGREES -> "sin"; case COS_DEGREES -> "cos";
                case REMAINDER -> "mod"; case WRAP_DEGREES -> "min_angle";
                default -> math.operator().name().toLowerCase(Locale.ROOT);
            };
            out.append("math.").append(name);
            return arguments(math.arguments(), out, depth, false);
        } else if (node instanceof ProgramNode.Member member && NAME.matcher(member.member()).matches()) {
            if (!append(member.target(), out, depth + 1)) return false;
            out.append('.').append(member.member());
        } else if (node instanceof ProgramNode.Symbol symbol) {
            var ref = symbol.ref();
            var name = ref.name();
            if (ref.domain() == ProgramNode.SymbolDomain.USER_FUNCTION) {
                // snap2 stores the bare name, newer programs use a namespaced symbol.
                if (name.startsWith("ysm.user-function:")) name = name.substring("ysm.user-function:".length());
                if (!NAME.matcher(name).matches()) return false;
                out.append("fn.").append(name);
                return arguments(symbol.arguments(), out, depth, false);
            } else if (ref.domain() == ProgramNode.SymbolDomain.EXTERNAL) {
                int separator = name.indexOf(':');
                if (separator < 0) return false;
                String group = name.substring(0, separator);
                name = name.substring(separator + 1);
                if (group.equals("ctrl")) {
                    if (!symbol.arguments().isEmpty() && !EQUIPMENT.contains(ref.name())
                        && !STRING_ARGUMENTS.contains(ref.name()) && !name.equals("set_beginning_transition_length")) return false;
                } else if (!(group.equals("math") || group.equals("query") || group.equals("ysm"))) return false;
                if (!NAME.matcher(name).matches()) return false;
                out.append(group).append('.').append(name);
                if (symbol.accessForm() == ProgramNode.AccessForm.INVOKE) {
                    if (EQUIPMENT.contains(ref.name()) || BONE_QUERY.contains(ref.name())) {
                        var arguments = symbol.arguments();
                        boolean control = group.equals("ctrl");
                        if (BONE_QUERY.contains(ref.name()) ? arguments.size() != 1 : arguments.size() < 2)
                            return false;
                        if (control && arguments.size() > 3) return false;
                        out.append('(');
                        for (int i = 0; i < arguments.size(); i++) {
                            if (i > 0) out.append(',');
                            var arg = arguments.get(i);
                            if (control && i == 2) {
                                if (!append(arg, out, depth + 1)) return false;
                            } else if (arg instanceof ProgramNode.StringLiteral literal
                                && safeText(literal.value(), false)) {
                                out.append("'").append(literal.value()).append("'");
                            } else if (arg instanceof ProgramNode.StringLiteral || !append(arg, out, depth + 1)) {
                                return false;
                            }
                        }
                        out.append(')');
                        return true;
                    }
                    boolean filter = group.equals("ysm") && (name.equals("first_order") || name.equals("second_order"));
                    if (!filter && !STRING_ARGUMENTS.contains(ref.name())
                        && symbol.arguments().stream().anyMatch(ProgramNode.StringLiteral.class::isInstance)) return false;
                    return arguments(symbol.arguments(), out, depth, filter);
                }
            } else {
                if (symbol.accessForm() != ProgramNode.AccessForm.READ || !NAME.matcher(name).matches()) return false;
                if (ref.domain() == ProgramNode.SymbolDomain.INSTANCE) {
                    if (MolangNames.isReservedRoamingSlot(name))
                        out.append("roaming.").append(MolangNames.roamingMember(name));
                    else out.append("v.").append(name);
                } else if (ref.domain() == ProgramNode.SymbolDomain.LOCAL) {
                    out.append("t.").append(name);
                } else return false;
            }
        } else return false;
        return true;
    }

    private static boolean arguments(List<ProgramNode> arguments, StringBuilder out, int depth, boolean filter) {
        out.append('(');
        if (filter) {
            if (arguments.size() < 2 || !(arguments.get(0) instanceof ProgramNode.StringLiteral key)
                || !safeText(key.value(), true)) return false;
            out.append('\'').append(key.value()).append('\'');
        }
        for (int i = filter ? 1 : 0; i < arguments.size(); i++) {
            if (i > 0) out.append(',');
            if (filter && arguments.get(i) instanceof ProgramNode.StringLiteral) return false;
            if (!append(arguments.get(i), out, depth + 1)) return false;
        }
        out.append(')');
        return true;
    }
}
