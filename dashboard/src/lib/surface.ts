/**
 * How a full-page staff surface (StaffSurface, LegacySurface) sits in the shell's scrolling <main>, a flex column:
 * grow to fill a short page, never shrink a tall one to the viewport (a shrunk surface lets the content overflow
 * past its painted background: design audit finding #10).
 */
export const SURFACE_FLEX = '1 0 auto'
