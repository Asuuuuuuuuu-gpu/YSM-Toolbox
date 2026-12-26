package vibeview.core;

import com.elfmcys.ysm.expression.EncodedProgramMapper;
import com.elfmcys.ysm.expression.frontend.MolangFrontend;
import com.elfmcys.ysm.proto.mixel.asset.model.ModelDataProto;
import com.elfmcys.ysm.proto.mixel.asset.model.data.AnimationFileProto;
import com.elfmcys.ysm.proto.mixel.asset.model.data.AnimationProto;
import com.elfmcys.ysm.proto.mixel.asset.model.data.InstructionKeyFrameProto;
import com.elfmcys.ysm.proto.mixel.common.ProgramProto;
import java.util.List;
import java.util.Map;

/** Exercises the snap2 compiler and its actual Portable Program V1 codec offline. */
public final class PreviewExpressionCheck {
    public static void main(String[] args) throws Exception {
        var frontend = new MolangFrontend();
        var location = new MolangFrontend.SourceLocation("test/keyframe");
        var predicate = frontend.compile("ctrl.idle || !ctrl.walk()", MolangFrontend.SourceMode.EXPRESSION, location);
        var condition = PreviewExpression.read(EncodedProgramMapper.toProto(predicate.program()));
        if (!"(ctrl.idle||(!ctrl.walk()))".equals(condition)) throw new AssertionError(condition);
        for (var query : List.of("ctrl.hold('mainhand',':sword')", "ctrl.use('offhand','#forge:tools')",
            "ctrl.armor('chest','$minecraft:elytra')", "query.is_item_name_any('mainhand','create:wrench')",
            "query.equipped_item_any_tag('mainhand','minecraft:swords')", "ysm.bone_rot('Root').z",
            "ysm.bone_pos('LeftArm').x","ysm.bone_scale('Head').y")) {
            var compiled = frontend.compile(query, MolangFrontend.SourceMode.EXPRESSION, location);
            var normalized = PreviewExpression.read(EncodedProgramMapper.toProto(compiled.program()));
            if (!query.equals(normalized)) throw new AssertionError(query + " became " + normalized);
        }
        var filters = frontend.compile("'偏航响应';v.y=ysm.first_order('\u540d\u79f0 Yaw', -0.07*query.yaw_speed, 0.5);"
            + "'位置响应';v.x=ysm.second_order('x\u8f74', q.position(0),2,0.6,0);", MolangFrontend.SourceMode.INSTRUCTION, location);
        var assignments = PreviewExpression.instructions(List.of(EncodedProgramMapper.toProto(filters.program())));
        if (!assignments.equals(List.of("v.y=ysm.first_order('\u540d\u79f0 Yaw',((-0.07)*query.yaw_speed),0.5);"
            + "v.x=ysm.second_order('x\u8f74',query.position(0.0),2.0,0.6,0.0);"))) throw new AssertionError(assignments);
        for (var source : List.of("ctrl.walk(1)", "ysm.first_order('x;v.y=0',1,2)",
            "ysm.second_order('x','other',1)", "ysm.some_other_call('other')")) {
            var unsupported = frontend.compile(source, MolangFrontend.SourceMode.EXPRESSION, location).program();
            if (!(PreviewExpression.read(EncodedProgramMapper.toProto(unsupported)) instanceof Map<?,?> encoded)
                || !encoded.containsKey("bytecode")) throw new AssertionError("Unexpected program output for " + source);
        }
        var source = "q.is_sneaking ? math.sin(90) * v.roaming.size : 0";
        var program = frontend.compile(source, MolangFrontend.SourceMode.EXPRESSION, location).program();
        var decoded = PreviewExpression.read(EncodedProgramMapper.toProto(program));
        if (!"(query.is_sneaking?(math.sin(90.0)*roaming.size):0.0)".equals(decoded))
            throw new AssertionError(decoded);
        if (!source.equals(PreviewExpression.read(ProgramProto.newBuilder().setSource(source).build())))
            throw new AssertionError("Changed source expression");
        var coalesce = frontend.compile("v.size ?? 1", MolangFrontend.SourceMode.EXPRESSION, location).program();
        if (!"(v.size??1.0)".equals(PreviewExpression.read(EncodedProgramMapper.toProto(coalesce))))
            throw new AssertionError("Lost unset-aware scale");
        for (var name : new String[]{"v.size", "roaming.size", "t.size"}) {
            var read = frontend.compile(name, MolangFrontend.SourceMode.EXPRESSION, location).program();
            if (!name.equals(PreviewExpression.read(EncodedProgramMapper.toProto(read))))
                throw new AssertionError("Lost variable read: " + name);
        }
        var channel = frontend.compile("v.bv=math.cos(q.anim_time)*2", MolangFrontend.SourceMode.EXPRESSION, location).program();
        if (!"(v.bv=(math.cos(query.anim_time)*2.0))".equals(PreviewExpression.read(EncodedProgramMapper.toProto(channel))))
            throw new AssertionError("Lost assignment in a bone channel");
        var write = frontend.compile("v.x=8;", MolangFrontend.SourceMode.INSTRUCTION, location).program();
        for (String statement : List.of("ysm.fx_pulse('impact',1.2,1);", "ysm.camera_fx('tint',0.2);",
                "ysm.camera_pulse('flash',1,0.5);", "ysm.bone_bloom('arm',0.6);", "ysm.bone_distortion('arm',0.4);")) {
            var command = frontend.compile(statement, MolangFrontend.SourceMode.INSTRUCTION, location).program();
            Object visual = PreviewExpression.instructions(List.of(EncodedProgramMapper.toProto(command))).get(0);
            if (!(visual instanceof String text) || !text.startsWith(statement.substring(0, statement.indexOf(','))))
                throw new AssertionError("Lost visual instruction: " + statement);
        }
        for (String query : List.of("ysm.fx_age()", "ysm.fx_progress()", "ysm.fx_duration()", "ysm.fx_arg(1)")) {
            var expression = frontend.compile(query, MolangFrontend.SourceMode.EXPRESSION, location).program();
            if (!(PreviewExpression.read(EncodedProgramMapper.toProto(expression)) instanceof String visual)
                || !visual.startsWith(query.substring(0, query.indexOf('(') + 1)))
                throw new AssertionError("Lost visual query: " + query);
        }
        if (!"(v.x=8.0)".equals(PreviewExpression.read(EncodedProgramMapper.toProto(write))))
            throw new AssertionError("Lost a single assignment");
        var timeline = frontend.compile("t.h=q.health/q.max_health;v.x=t.h;roaming.last=v.x;",
            MolangFrontend.SourceMode.INSTRUCTION, location).program();
        var clip = AnimationProto.newBuilder().setName("demo").setLength(20)
            .addInstructionKeyframes(InstructionKeyFrameProto.newBuilder().setStartTick(10)
                .addPrograms(EncodedProgramMapper.toProto(timeline))
                .addPrograms(ProgramProto.newBuilder().setSource("v.x=0;").build()).build())
            .addInstructionKeyframes(InstructionKeyFrameProto.newBuilder().setStartTick(0)
                .addPrograms(EncodedProgramMapper.toProto(write)).build()).build();
        var untimed = AnimationProto.newBuilder().setName("untimed").setLength(Float.MAX_VALUE)
            .addInstructionKeyframes(InstructionKeyFrameProto.newBuilder().setStartTick(20)
                .addPrograms(EncodedProgramMapper.toProto(write)).build()).build();
        var file = AnimationFileProto.newBuilder().addAnimations(clip).addAnimations(untimed).build();
        var model = ModelDataProto.newBuilder().putAnimationFiles("main", file).build();
        var clips = PreviewBundle.target("player", false, Map.of(), model).animations();
        var preview = clips.get("main/demo");
        if (preview.duration() != 1 || clips.get("main/untimed").duration() != 0)
            throw new AssertionError("Timeline instructions must not define clip length");
        if (!preview.timeline().equals(List.of(
            new PreviewBundle.TimelineFrame(0, List.of("v.x=8.0;")),
            new PreviewBundle.TimelineFrame(0.5f, List.of("t.h=(query.health/query.max_health);v.x=t.h;roaming.last=v.x;", "v.x=0;"))
        ))) throw new AssertionError("Lost instruction time, order or scope: " + preview.timeline());
        var body = frontend.compile("t.sum=0;for_each(t.i,args,{t.i<0?{continue;};t.sum=t.sum+t.i;});"
            + "loop(2,{t.sum>20?{break;};t.sum=t.sum+1;});"
            + "return args[0]?{return fn.twice(t.sum);}:ysm.perlin_noise('123',0,0,q.life_time);",
            MolangFrontend.SourceMode.USER_FUNCTION, location);
        var functions = com.elfmcys.ysm.proto.mixel.asset.strings.StringDataProto.newBuilder()
            .addUserFunctions(com.elfmcys.ysm.proto.mixel.asset.strings.data.UserFunctionProto.newBuilder()
                .setName("demo@player_update").setBody(EncodedProgramMapper.toProto(body.program())).build()).build();
        var normalized = PreviewBundle.functions(functions).get("demo@player_update");
        for (var part : List.of("for_each(t.i,t.args,", "continue;", "loop(2.0,", "break;", "t.args[0.0]",
            "return fn.twice(t.sum)", "ysm.perlin_noise('123',0.0,0.0,query.life_time)")) {
            if (!(normalized instanceof String text) || !text.contains(part))
                throw new AssertionError("Missing " + part + " in " + normalized);
        }
        var field = frontend.compile("t.a.amount=args[0];return t.a.amount;",
            MolangFrontend.SourceMode.USER_FUNCTION, location);
        var fieldText = PreviewExpression.function(EncodedProgramMapper.toProto(field.program()));
        if (!"t.a.amount=t.args[0.0];return t.a.amount;".equals(fieldText)) throw new AssertionError(fieldText);
        for (var value : List.of("ysm.projectile_owner->query.health", "ysm.bone_pivot_abs('Body').x",
            "query.relative_block_has_any_tag(0,1,1,'minecraft:replaceable')",
            "ysm.has_any_curios('head','create:goggles')", "ctrl.ride('vehicle','#mod:mounts')",
            "ysm.equipped_enchantment_level('mainhand','minecraft:fortune')")) {
            var expr = frontend.compile(value, MolangFrontend.SourceMode.EXPRESSION, location);
            var output = PreviewExpression.read(EncodedProgramMapper.toProto(expr.program()));
            if (!(output instanceof String text) || !text.contains(value.split("[.(]")[0]+"."))
                throw new AssertionError("Missing " + value + " in " + output);
        }
        var handler = frontend.compile("ctrl.walk?{ctrl.set_animation('walkBack',ctrl.loop);return ctrl.state_continue;};"
            + "return ctrl.state_bypass;", MolangFrontend.SourceMode.USER_FUNCTION, location);
        var coded = PreviewExpression.function(EncodedProgramMapper.toProto(handler.program()));
        if (!coded.toString().contains("ctrl.set_animation('walkBack',ctrl.loop);return ctrl.state_continue;"))
            throw new AssertionError(coded);
        PreviewControllerCheck.check();
    }
}
