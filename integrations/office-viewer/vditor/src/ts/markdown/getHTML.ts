import { stripImageRenderSources } from "../../../../resource/markdown/imageRenderSource.js";

export const getHTML = (vditor: IVditor) => {
    const editor = vditor[vditor.currentMode].element.cloneNode(true) as HTMLElement;
    stripImageRenderSources(editor);
    if (vditor.currentMode === "wysiwyg") {
        return vditor.lute.VditorDOM2HTML(editor.innerHTML);
    }
    if (vditor.currentMode === "ir") {
        return vditor.lute.VditorIRDOM2HTML(editor.innerHTML);
    }
};
