import {getEventName} from "../util/compatibility";
import {FindBar} from "../ui/FindBar";
import {MenuItem} from "./MenuItem";

const findBars = new WeakMap<IVditor, FindBar>();

export function openFind(vditor: IVditor, replace = false) {
    let bar = findBars.get(vditor);
    if (!bar) {
        bar = new FindBar(vditor);
        vditor.toolbar.element.appendChild(bar.element);
        findBars.set(vditor, bar);
    }

    if (replace) {
        if (bar.isVisible()) {
            bar.focusReplaceInput();
        } else {
            bar.showReplace();
        }
    } else if (bar.isVisible()) {
        bar.focusInput();
    } else {
        bar.show(true);
    }
}

export class Find extends MenuItem {
    constructor(vditor: IVditor, menuItem: IMenuItem) {
        super(vditor, menuItem);

        const btn = this.element.children[0] as HTMLElement;

        btn.addEventListener(getEventName(), (e) => {
            e.preventDefault();
            openFind(vditor);
        });

        document.addEventListener("keydown", (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === "f") {
                e.preventDefault();
                openFind(vditor);
                return;
            }

            if ((e.ctrlKey || e.metaKey) && e.key === "r") {
                e.preventDefault();
                openFind(vditor, true);
            }
        });
    }
}
