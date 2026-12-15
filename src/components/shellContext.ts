"use client";

import { createContext } from "react";

/** What the app shell tells the page inside it: the sidebar entry the page belongs to. */
export const ShellContext = createContext<{ section: string | null }>({ section: null });

/** Fired when a sidebar / top-bar link is clicked, so a record open on the same page closes. */
export const SHELL_NAVIGATE_EVENT = "vms:navigate";
