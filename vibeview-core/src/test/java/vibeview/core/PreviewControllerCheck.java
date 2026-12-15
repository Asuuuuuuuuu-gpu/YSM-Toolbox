package vibeview.core;

import com.elfmcys.ysm.expression.EncodedProgramMapper;
import com.elfmcys.ysm.expression.frontend.MolangFrontend;
import com.elfmcys.ysm.proto.mixel.asset.model.ModelDataProto;
import com.elfmcys.ysm.proto.mixel.asset.model.data.*;
import com.elfmcys.ysm.proto.mixel.common.ProgramProto;

import java.util.List;
import java.util.Map;

final class PreviewControllerCheck {
    static void check() throws Exception {
        var frontend = new MolangFrontend();
        var condition = frontend.compile("v.walk", MolangFrontend.SourceMode.EXPRESSION,
            new MolangFrontend.SourceLocation("test/controller")).program();
        var blend = BlendTransitionProto.newBuilder()
            .addPoints(BlendPointProto.newBuilder().setKey(0.25f).setValue(0).build())
            .addPoints(BlendPointProto.newBuilder().setKey(0).setValue(1).build()).build();
        var state = StateProto.newBuilder().setName("start")
            .addAnimations(AnimationReferenceProto.newBuilder().setName("idle")
                .setCondition(ProgramProto.newBuilder().setSource("true").build()).build())
            .addTransitions(TransitionProto.newBuilder().setDst("walk")
                .setCondition(EncodedProgramMapper.toProto(condition)).build())
            .addOnEntry(ProgramProto.newBuilder().setSource("v.x=1;").build())
            .addOnExit(ProgramProto.newBuilder().setSource("v.x=0;").build())
            .setBlendTransition(blend).build();
        var controller = AnimationControllerProto.newBuilder().setName("player.main").setDefaultState("start")
            .addStates(state).addStates(StateProto.newBuilder().setName("walk").build()).build();
        var file = AnimationControllerFileProto.newBuilder().addControllers(controller).build();
        var model = ModelDataProto.newBuilder().putAnimationControllers("custom", file).build();
        var target = PreviewBundle.target("player", false, Map.of(), model);
        var main = target.controllers().get("player.main");
        var start = main.states().get(main.initialState());
        if (!start.animations().equals(List.of(new PreviewBundle.AnimationReference("idle", "true")))
            || !start.transitions().equals(List.of(new PreviewBundle.Transition("walk", "v.walk")))
            || !start.onEntry().equals(List.of("v.x=1;")) || !start.onExit().equals(List.of("v.x=0;"))
            || start.blendTransition() != 0.25f || start.blendPoints().get(0).value() != 1)
            throw new AssertionError(start);
    }
}
