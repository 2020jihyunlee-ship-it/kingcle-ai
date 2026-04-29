"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.activate = activate;
exports.deactivate = deactivate;
const vscode = require("vscode");
const KingcleViewProvider_1 = require("./panels/KingcleViewProvider");
function activate(context) {
    const provider = new KingcleViewProvider_1.KingcleViewProvider(context);
    context.subscriptions.push(vscode.window.registerWebviewViewProvider('kingcle-ai.chatView', provider, {
        webviewOptions: { retainContextWhenHidden: true }
    }));
    context.subscriptions.push(vscode.commands.registerCommand('kingcle-ai.open', () => {
        vscode.commands.executeCommand('kingcle-ai.chatView.focus');
    }));
    vscode.commands.executeCommand('kingcle-ai.chatView.focus');
}
function deactivate() { }
//# sourceMappingURL=extension.js.map