import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  message: string;
  onReload?: () => void;
}

export default class ViewBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Cockpit view failed to render.', error, info);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return <div className="error-notice" role="alert">
      <span>{this.props.message}</span>
      <button type="button" className="quiet-button" onClick={this.props.onReload ?? (() => this.setState({ failed: false }))}>
        Reload view
      </button>
    </div>;
  }
}
