import * as autocomplete from "@codemirror/autocomplete";
import * as commands from "@codemirror/commands";
import * as language from "@codemirror/language";
import * as state from "@codemirror/state";
import * as view from "@codemirror/view";
import * as lezerCommon from "@lezer/common";
import * as highlight from "@lezer/highlight";
import * as lezerLr from "@lezer/lr";

export type CmLangFactoryMap = Record<string, () => language.LanguageSupport>;

declare global {
    // eslint-disable-next-line no-var
    var __VditorCMRuntime: Record<string, unknown> | undefined;
    // eslint-disable-next-line no-var
    var __VditorCMChunks: Record<string, CmLangFactoryMap> | undefined;
}

const initialScriptSrc =
    typeof document !== "undefined"
        ? (document.currentScript as HTMLScriptElement | null)?.src ?? ""
        : "";

let configuredCdn = initialScriptSrc
    ? initialScriptSrc.replace(/\/dist\/index\.min\.js(?:[?#].*)?$/, "")
    : "";

export const setCodeMirrorCdn = (cdn?: string) => {
    if (cdn) {
        configuredCdn = cdn.replace(/\/+$/, "");
    }
};

export const getCodeMirrorCdn = (): string => configuredCdn;

export const ensureCodeMirrorRuntimeGlobal = () => {
    if (!globalThis.__VditorCMRuntime) {
        globalThis.__VditorCMRuntime = {
            "@codemirror/autocomplete": autocomplete,
            "@codemirror/commands": commands,
            "@codemirror/language": language,
            "@codemirror/state": state,
            "@codemirror/view": view,
            "@lezer/common": lezerCommon,
            "@lezer/highlight": highlight,
            "@lezer/lr": lezerLr,
        };
    }
    if (!globalThis.__VditorCMChunks) {
        globalThis.__VditorCMChunks = {};
    }
    return globalThis.__VditorCMChunks;
};

ensureCodeMirrorRuntimeGlobal();
