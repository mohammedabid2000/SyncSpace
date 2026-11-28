import { Component } from "react";
import type { ErrorInfo, ReactNode } from "react";
import { buttonClasses } from "../components/buttonStyles";

// Last line of defence: a render error anywhere below this shows a page the user
// can act on instead of a blank white screen.

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // TODO(devops): forward this to the ELK stack once the frontend ships logs
    console.error("Unhandled render error", error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <main className="flex min-h-screen flex-col items-center justify-center px-6 text-center">
        <img src="/syncspace-logo.svg" alt="" className="h-12 w-auto" />
        <h1 className="mt-8 text-[32px] font-normal leading-tight tracking-[-0.02em] text-secondary md:text-[40px]">
          Something went <span className="accent-word">wrong</span>
        </h1>
        <p className="mt-4 max-w-md leading-relaxed text-muted-foreground">
          The page stopped unexpectedly. Reloading usually sorts it out.
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className={buttonClasses({ variant: "secondary", size: "base", className: "mt-8" })}
        >
          Reload the page
        </button>
      </main>
    );
  }
}

export default ErrorBoundary;
