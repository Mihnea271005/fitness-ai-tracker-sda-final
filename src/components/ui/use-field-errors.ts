"use client";

import { useState } from "react";

/**
 * Marks the fields a form's check rejected, for `<TextField {...mark("name")} />`.
 * `fields` comes from the server action's state (a new array after every submit, so each
 * submit's verdict replaces the last one). Typing in a marked field takes its mark away.
 */
export function useFieldErrors(fields: readonly string[] | undefined) {
  const [state, setState] = useState({ source: fields, bad: fields ?? [] });
  let bad = state.bad;
  if (state.source !== fields) {
    bad = fields ?? [];
    setState({ source: fields, bad });
  }
  return (name: string) => ({
    error: bad.includes(name),
    onInput: () => {
      if (bad.includes(name)) setState((s) => ({ ...s, bad: s.bad.filter((f) => f !== name) }));
    },
  });
}
