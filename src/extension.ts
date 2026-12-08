import * as vscode from "vscode";
import * as path from "path";
import * as fs from "fs";
import * as os from "os";
import { interpretSource, PSeIntError } from "./interpreter";
import { VSCodeIO } from "./interpreter/runtime";
import {
  extendMarkdownIt,
  parseMarkdownPseintBlocks,
  prepareMarkdownSnippet,
} from "./markdown";
import {
  analyzeBlockDiagnostics,
  buildRunCommand,
  getClearCommand,
} from "./helpers";

const PSEINT_TERMINAL_NAME = "PSeInt";

let pseintOutputChannel: vscode.OutputChannel | undefined;
let runtimeDiagnostics: vscode.DiagnosticCollection | undefined;

const KNOWN_PATHS: Record<string, string[]> = {
  darwin: [
    "/Applications/PSeInt.app/Contents/MacOS/pseint",
    "/Applications/PSeInt.app/Contents/MacOS/PSeInt",
    path.join(process.env.HOME || "", "Applications/PSeInt.app/Contents/MacOS/pseint"),
  ],
  linux: [
    "/usr/bin/pseint",
    "/usr/local/bin/pseint",
    path.join(process.env.HOME || "", ".local/bin/pseint"),
    path.join(process.env.HOME || "", ".local/share/pseint/bin/pseint"),
    path.join(process.env.HOME || "", "pseint/bin/pseint"),
    "/opt/pseint/bin/pseint",
    "/opt/pseint/pseint",
    path.join(process.env.HOME || "", "pseint/pseint"),
  ],
  win32: [
    "C:\\Program Files\\PSeInt\\pseint.exe",
    "C:\\Program Files (x86)\\PSeInt\\pseint.exe",
    path.join(process.env.LOCALAPPDATA || "", "PSeInt\\pseint.exe"),
  ],
};

function findPseintExecutable(): string | undefined {
  const config = vscode.workspace.getConfiguration("pseint");
  const configuredPath = config.get<string>("executablePath");

  if (configuredPath && fs.existsSync(configuredPath)) {
    return configuredPath;
  }

  const platform = process.platform;
  const paths = KNOWN_PATHS[platform] || [];

  for (const p of paths) {
    if (fs.existsSync(p)) {
      return p;
    }
  }

  return undefined;
}

function getOrCreateTerminal(): vscode.Terminal {
  const existing = vscode.window.terminals.find(
    (t) => t.name === PSEINT_TERMINAL_NAME
  );
  if (existing) {
    return existing;
  }
  return vscode.window.createTerminal(PSEINT_TERMINAL_NAME);
}

async function runPseintFile(uri?: vscode.Uri) {
  const editor = vscode.window.activeTextEditor;
  if (!uri && !editor) {
    vscode.window.showErrorMessage("No hay archivo PSeInt abierto.");
    return;
  }

  const filePath = uri?.fsPath || editor!.document.uri.fsPath;

  if (!filePath.endsWith(".psc")) {
    vscode.window.showWarningMessage("El archivo no es un archivo PSeInt (.psc).");
    return;
  }

  const config = vscode.workspace.getConfiguration("pseint");

  if (config.get<boolean>("saveBeforeRun") && editor?.document.isDirty) {
    await editor.document.save();
  }

  const pseintPath = findPseintExecutable();

  if (!pseintPath) {
    // PSeInt no instalado — usar intérprete embebido automáticamente
    return runWithInterpreter(uri);
  }

  const args = config.get<string[]>("runArgs") || ["--nouser"];
  const terminal = getOrCreateTerminal();

  if (config.get<boolean>("clearTerminalBeforeRun")) {
    terminal.sendText(getClearCommand(process.platform));
  }

  const command = buildRunCommand(
    pseintPath,
    args,
    filePath,
    vscode.env.shell,
    process.platform
  );

  terminal.show(true);
  terminal.sendText(command);
}

async function runCodeWithInterpreter(
  source: string,
  label: string,
  documentUri?: vscode.Uri
) {
  if (!pseintOutputChannel) {
    pseintOutputChannel = vscode.window.createOutputChannel("PSeInt - Intérprete");
  }

  runtimeDiagnostics?.clear();
  pseintOutputChannel.clear();
  pseintOutputChannel.show(true);
  pseintOutputChannel.appendLine("═══ Ejecutando: " + label + " ═══\n");

  const io = new VSCodeIO(pseintOutputChannel);

  try {
    await interpretSource(source, io);
    pseintOutputChannel.appendLine("\n═══ Ejecución completada ═══");
  } catch (error) {
    if (error instanceof PSeIntError) {
      pseintOutputChannel.appendLine(`\n❌ ${error.message}`);
      if (runtimeDiagnostics && documentUri) {
        const range = new vscode.Range(error.line - 1, 0, error.line - 1, 1000);
        runtimeDiagnostics.set(documentUri, [
          new vscode.Diagnostic(range, error.message, vscode.DiagnosticSeverity.Error),
        ]);
      }
    } else {
      pseintOutputChannel.appendLine(`\n❌ Error inesperado: ${error}`);
    }
  }
}

class MarkdownPseintCodeLensProvider implements vscode.CodeLensProvider {
  provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    const blocks = parseMarkdownPseintBlocks(document.getText());
    const lenses: vscode.CodeLens[] = [];
    const hasPseintBinary = Boolean(findPseintExecutable());

    for (const block of blocks) {
      if (!block.code.trim()) continue;
      const range = new vscode.Range(block.startLine, 0, block.startLine, 0);
      const label = `${path.basename(document.fileName)}:${block.startLine + 1}`;

      if (hasPseintBinary) {
        lenses.push(
          new vscode.CodeLens(range, {
            title: "$(play) Ejecutar PSeInt",
            tooltip: "Ejecutar este bloque en el terminal con PSeInt",
            command: "pseint.runMarkdownBlock",
            arguments: [block.code, label],
          })
        );
      } else {
        lenses.push(
          new vscode.CodeLens(range, {
            title: "$(debug-start) Intérprete",
            tooltip: "Ejecutar este bloque con el intérprete embebido",
            command: "pseint.runMarkdownBlockInterpreter",
            arguments: [block.code, label],
          })
        );
      }
    }

    return lenses;
  }
}

async function runMarkdownBlock(code?: string, label?: string) {
  if (typeof code !== "string" || !code.trim()) {
    vscode.window.showWarningMessage("El bloque de código PSeInt está vacío.");
    return;
  }

  const prepared = prepareMarkdownSnippet(code);
  const pseintPath = findPseintExecutable();

  if (!pseintPath) {
    return runCodeWithInterpreter(prepared, label || "Markdown snippet");
  }

  const safeName = (label || "snippet").replace(/[^a-zA-Z0-9._-]/g, "_");
  const tmpFile = path.join(os.tmpdir(), `pseint-md-${safeName}.psc`);
  fs.writeFileSync(tmpFile, prepared, "utf8");

  const config = vscode.workspace.getConfiguration("pseint");
  const args = config.get<string[]>("runArgs") || ["--nouser"];
  const terminal = getOrCreateTerminal();

  if (config.get<boolean>("clearTerminalBeforeRun")) {
    terminal.sendText(getClearCommand(process.platform));
  }

  const command = buildRunCommand(
    pseintPath,
    args,
    tmpFile,
    vscode.env.shell,
    process.platform
  );
  terminal.show(true);
  terminal.sendText(command);
}

async function runMarkdownBlockInterpreter(code?: string, label?: string) {
  if (typeof code !== "string" || !code.trim()) {
    vscode.window.showWarningMessage("El bloque de código PSeInt está vacío.");
    return;
  }

  const prepared = prepareMarkdownSnippet(code);
  return runCodeWithInterpreter(prepared, label || "Markdown snippet");
}

async function runWithInterpreter(uri?: vscode.Uri) {
  const editor = vscode.window.activeTextEditor;
  if (!uri && !editor) {
    vscode.window.showErrorMessage("No hay archivo PSeInt abierto.");
    return;
  }

  const document = uri
    ? await vscode.workspace.openTextDocument(uri)
    : editor!.document;

  if (!document.fileName.endsWith(".psc")) {
    vscode.window.showWarningMessage("El archivo no es un archivo PSeInt (.psc).");
    return;
  }

  const config = vscode.workspace.getConfiguration("pseint");
  if (config.get<boolean>("saveBeforeRun") && editor?.document.isDirty) {
    await editor.document.save();
  }

  return runCodeWithInterpreter(
    document.getText(),
    path.basename(document.fileName),
    document.uri
  );
}

function provideDiagnostics(
  document: vscode.TextDocument,
  diagnosticCollection: vscode.DiagnosticCollection
) {
  if (document.languageId !== "pseint") return;

  const issues = analyzeBlockDiagnostics(document.getText());
  const diagnostics = issues.map(
    (issue) =>
      new vscode.Diagnostic(
        new vscode.Range(issue.line, 0, issue.line, issue.length),
        issue.message,
        vscode.DiagnosticSeverity.Error
      )
  );

  diagnosticCollection.set(document.uri, diagnostics);
}

export function activate(context: vscode.ExtensionContext) {
  const diagnosticCollection =
    vscode.languages.createDiagnosticCollection("pseint");

  runtimeDiagnostics = vscode.languages.createDiagnosticCollection("pseint-runtime");
  context.subscriptions.push(runtimeDiagnostics);

  context.subscriptions.push(
    vscode.commands.registerCommand("pseint.run", (uri?: vscode.Uri) => {
      return runPseintFile(uri);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("pseint.runInterpreter", (uri?: vscode.Uri) => {
      return runWithInterpreter(uri);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand(
      "pseint.runMarkdownBlock",
      (code?: string, label?: string) => {
        return runMarkdownBlock(code, label);
      }
    )
  );

  context.subscriptions.push(
    vscode.commands.registerCommand(
      "pseint.runMarkdownBlockInterpreter",
      (code?: string, label?: string) => {
        return runMarkdownBlockInterpreter(code, label);
      }
    )
  );

  context.subscriptions.push(
    vscode.languages.registerCodeLensProvider(
      { language: "markdown" },
      new MarkdownPseintCodeLensProvider()
    )
  );

  context.subscriptions.push(diagnosticCollection);

  if (vscode.window.activeTextEditor) {
    provideDiagnostics(
      vscode.window.activeTextEditor.document,
      diagnosticCollection
    );
  }

  context.subscriptions.push(
    vscode.workspace.onDidChangeTextDocument((e) => {
      provideDiagnostics(e.document, diagnosticCollection);
    })
  );

  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument((doc) => {
      provideDiagnostics(doc, diagnosticCollection);
    })
  );

  context.subscriptions.push(
    vscode.workspace.onDidCloseTextDocument((doc) => {
      diagnosticCollection.delete(doc.uri);
    })
  );

  return {
    extendMarkdownIt,
  };
}

export function deactivate() {}
