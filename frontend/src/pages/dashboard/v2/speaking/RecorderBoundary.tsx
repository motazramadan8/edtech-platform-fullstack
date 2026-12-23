import { Component, type ErrorInfo, type ReactNode } from 'react'

/**
 * A failed recorder must never blank the exam (CLAUDE.md, the standing rule for effects that can fail): anything it
 * throws shows `fallback` in its place and the rest of the question stays usable.
 */
export class RecorderBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.warn('speaking recorder failed', error.message, info.componentStack)
  }
  render() { return this.state.failed ? this.props.fallback : this.props.children }
}
