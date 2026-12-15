package vibeview.core;

import com.elfmcys.ysm.proto.mixel.common.StringPairProto;
import com.elfmcys.ysm.proto.mixel.manifest.info.SettingsProto;
import java.util.ArrayList;
import java.util.List;

/** Preserve declaration order, including named groups, nested forms and label actions. */
public record PreviewWheel(List<Item> entries,List<Group> groups,List<Button> buttons) {
    public record Item(String key,String text) {}
    public record Group(String id,List<Item> entries) {}
    public record Button(String id,String name,String sound,List<Form> forms) {}
    public record Form(String type,String title,String description,Object read,Object write,
                       float step,float min,float max,List<Label> labels) {}
    public record Label(String name,Object action) {}

    private static List<Item> items(List<StringPairProto> values) {
        return values.stream().map(row -> new Item(row.key(),row.value_())).toList();
    }

    public static PreviewWheel read(SettingsProto settings) throws Exception {
        var groups = new ArrayList<Group>();
        for(var g : settings.extraAnimationClassify())groups.add(new Group(g.id(),items(g.extraAnimation())));
        var buttons = new ArrayList<Button>();
        for(var b : settings.extraAnimationButtons()){
            var forms = new ArrayList<Form>();
            for(var f : b.configForms()){
                var labels = new ArrayList<Label>();
                for(var l : f.labels())labels.add(new Label(l.name(),PreviewExpression.function(l.actionProgram())));
                forms.add(new Form(f.type(),f.title(),f.description(),PreviewExpression.read(f.readProgram()),
                    PreviewExpression.function(f.writeProgram()),f.step(),f.min(),f.max(),labels));
            }
            buttons.add(new Button(b.id(),b.name(),b.sound(),forms));
        }
        return new PreviewWheel(items(settings.extraAnimation()),groups,buttons);
    }
}
