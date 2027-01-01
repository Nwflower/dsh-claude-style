import * as React from 'react'

/**
 * Host UI primitives test stand-in for Vitest browser mechanism specs (D92):
 * the package root is the host-side `apply` entry and the client bundle uses
 * DSH's `__ModuleLoader__` format, which Vite cannot import as ESM.
 */
export function Tooltip({ children }: { label?: string, side?: string, children?: React.ReactNode }) {
  return React.createElement(React.Fragment, null, children)
}
