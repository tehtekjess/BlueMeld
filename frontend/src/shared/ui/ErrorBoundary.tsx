import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "./Button";

/** Catches a render error so one broken page does not blank the whole area. `resetKey` (the path) clears it on navigation. */
export class ErrorBoundary extends Component<{ resetKey?: unknown; children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }
  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("BlueMeld page error", error, info.componentStack);
  }
  override componentDidUpdate(prev: { resetKey?: unknown }): void {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }
  override render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div className="page">
        <div className="empty" role="alert" data-testid="error-boundary">
          <AlertTriangle size={22} color="var(--danger)" />
          <div style={{ fontWeight: 600, color: "var(--text-2)" }}>Something went wrong on this page</div>
          <div className="small" style={{ marginTop: 4 }}>
            {this.state.error.message}
          </div>
          <div className="row" style={{ marginTop: 10, justifyContent: "center" }}>
            <Button size="sm" onClick={() => this.setState({ error: null })}>
              Try again
            </Button>
            <Button size="sm" onClick={() => window.location.reload()}>
              Reload the page
            </Button>
          </div>
        </div>
      </div>
    );
  }
}
