import { Component, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { tr } from "@/lib/i18n";

/**
 * A render error under this boundary would otherwise unmount the whole app and leave a blank window. This shows what happened
 * and two ways out: try drawing again (the app reads its saved tabs back), or reload the window.
 */
export class AppErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error(error);
  }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div role="alert" className="flex h-dvh flex-col items-center justify-center gap-3 bg-background p-6 text-center text-sm text-foreground">
        <h1 className="text-base font-medium">{tr("ikeTerm gặp lỗi khi vẽ màn hình")}</h1>
        <p className="max-w-xl break-words text-muted-foreground">{error.message}</p>
        <div className="flex gap-2">
          <Button onClick={() => this.setState({ error: null })}>{tr("Thử lại")}</Button>
          <Button variant="outline" onClick={() => location.reload()}>
            {tr("Tải lại cửa sổ")}
          </Button>
        </div>
      </div>
    );
  }
}
