import * as vscode from 'vscode';
import { KingcleViewProvider } from './panels/KingcleViewProvider';

export function activate(context: vscode.ExtensionContext) {
  const provider = new KingcleViewProvider(context);

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider('kingcle-ai.chatView', provider, {
      webviewOptions: { retainContextWhenHidden: true }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('kingcle-ai.open', () => {
      vscode.commands.executeCommand('kingcle-ai.chatView.focus');
    })
  );

  vscode.commands.executeCommand('kingcle-ai.chatView.focus');
}

export function deactivate() {}
