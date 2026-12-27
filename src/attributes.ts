import type * as config from './config';
let localConfig: typeof config;

export function init(configuration: typeof config): void {
    localConfig = configuration;
}

export function getAttribute<T>(tag: string, attribute: string, defaultValue: T, ignoreDefaultHighlight?: boolean): T {
    const custom = localConfig.customHighlight();
    const key = localConfig.isRegexCaseSensitive()
        ? tag
        : Object.keys(custom).find((t) => t.toLowerCase() === tag.toLowerCase());
    const value = key && custom[key]?.[attribute];
    if (value !== undefined) return value as T;
    if (!ignoreDefaultHighlight) {
        const fallback = localConfig.defaultHighlight()?.[attribute];
        if (fallback !== undefined) return fallback as T;
    }
    return defaultValue;
}

export function getIcon(tag: string): string | undefined {
    return getAttribute<string | undefined>(tag, 'icon', undefined);
}

export function getIconColour(tag: string): string {
    const useColourScheme = localConfig.shouldUseColourScheme();

    let colour = getAttribute<string | undefined>(tag, 'iconColor', undefined);
    if (colour === undefined) {
        colour = getAttribute<string | undefined>(tag, 'iconColour', undefined, useColourScheme);
    }
    if (colour === undefined && useColourScheme) {
        colour = getSchemeColour(tag, localConfig.backgroundColourScheme());
    }

    if (colour === undefined) {
        const foreground = getAttribute<string | undefined>(tag, 'foreground', undefined, useColourScheme);
        const background = getAttribute<string | undefined>(tag, 'background', undefined, useColourScheme);

        colour = foreground ? foreground : background ? background : 'green';
    }

    return colour;
}

export function getSchemeColour(tag: string, colours: string[]): string | undefined {
    const index = localConfig.tags().indexOf(tag);
    if (colours && colours.length > 0) {
        return colours[index % colours.length];
    }
    return undefined;
}

export function getForeground(tag: string): string | undefined {
    const useColourScheme = localConfig.shouldUseColourScheme();
    let colour = getAttribute<string | undefined>(tag, 'foreground', undefined, useColourScheme);
    if (colour === undefined && useColourScheme) {
        colour = getSchemeColour(tag, localConfig.foregroundColourScheme());
    }
    return colour;
}

export function getBackground(tag: string): string | undefined {
    const useColourScheme = localConfig.shouldUseColourScheme();
    let colour = getAttribute<string | undefined>(tag, 'background', undefined, useColourScheme);
    if (colour === undefined && useColourScheme) {
        colour = getSchemeColour(tag, localConfig.backgroundColourScheme());
    }
    return colour;
}
