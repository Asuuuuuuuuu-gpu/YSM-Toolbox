package com.elfmcys.ysm.format.parser;

import com.elfmcys.ysm.format.parser.pojo.controller.*;
import com.google.gson.JsonObject;
import java.util.LinkedHashMap;

import static com.elfmcys.ysm.format.parser.PortableGeometry.*;

final class PortableControllers {
    private PortableControllers() {}

    private static State state(JsonObject o) {
        var result = new State();
        if (o.has("animations")) {
            var reader = new AnimationEntry.Adapter();
            for (var entry : o.getAsJsonArray("animations"))
                result.animations.add(reader.deserialize(entry, null, null));
        }
        if (o.has("transitions")) {
            var reader = new Transition.Adapter();
            for (var entry : o.getAsJsonArray("transitions"))
                result.transitions.add(reader.deserialize(entry, null, null));
        }
        if (o.has("sound_effects")) {
            for (var entry : o.getAsJsonArray("sound_effects")) {
                var effect = new SoundEffect();
                effect.effect = text(entry.getAsJsonObject(), "effect", "");
                result.soundEffects.add(effect);
            }
        }
        result.onEntry = strings(o, "on_entry");
        result.onExit = strings(o, "on_exit");
        if (o.has("blend_transition"))
            result.blendTransition = new BlendTransition.Adapter().deserialize(o.get("blend_transition"), null, null);
        result.blendViaShortestPath = flag(o, "blend_via_shortest_path");
        return result;
    }

    static AnimationControllerFile read(JsonObject o) {
        var result = new AnimationControllerFile();
        result.animationControllers = new LinkedHashMap<>();
        for (var entry : o.getAsJsonObject("animation_controllers").entrySet()) {
            var raw = entry.getValue().getAsJsonObject();
            var control = new AnimationController();
            control.initialState = text(raw, "initial_state", "default");
            if (raw.has("states"))
                for (var state : raw.getAsJsonObject("states").entrySet())
                    control.states.put(state.getKey(), state(state.getValue().getAsJsonObject()));
            result.animationControllers.put(entry.getKey(), control);
        }
        return result;
    }
}
