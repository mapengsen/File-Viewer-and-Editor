import { getEventName } from "../util/compatibility";
import { MenuItem } from "./MenuItem";

export class Help extends MenuItem {
    constructor(vditor: IVditor, menuItem: IMenuItem) {
        super(vditor, menuItem);
        this.element.children[0].addEventListener(getEventName(), () => {
            window.open("https://github.com/mapengsen/File-Viewer-and-Editor#readme", "_blank", "noopener");
        });
    }
}
