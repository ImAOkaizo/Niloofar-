import notifier from "node-notifier";

/** Abstract desktop toast sender so daemon tests run without OS GUI popups. */
export interface ToastNotifier {
  notify(title: string, message: string): Promise<void>;
}

/** Windows/desktop toast notifier powered by `node-notifier`. */
export class NodeNotifierToastNotifier implements ToastNotifier {
  /** Display a desktop toast notification and resolve once dispatched. */
  notify(title: string, message: string): Promise<void> {
    return new Promise((resolve, reject) => {
      notifier.notify({ title, message, wait: false }, (error) => {
        if (error !== null) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }
}
