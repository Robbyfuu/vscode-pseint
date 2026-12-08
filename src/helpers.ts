export interface BlockDiagnostic {
  line: number;
  length: number;
  message: string;
}

const POWERSHELL_SHELL_REGEX = /(?:^|[\\/])(pwsh|powershell)(?:\.exe)?$/i;

export function isPowerShell(shell: string, platform: NodeJS.Platform): boolean {
  const trimmed = shell.trim();
  if (trimmed) {
    return POWERSHELL_SHELL_REGEX.test(trimmed);
  }
  return platform === "win32";
}

export function buildRunCommand(
  pseintPath: string,
  args: string[],
  filePath: string,
  shell: string,
  platform: NodeJS.Platform
): string {
  const quotedExe = `"${pseintPath}"`;
  const quotedFile = `"${filePath}"`;
  const argsPart = args.length > 0 ? ` ${args.join(" ")}` : "";
  const prefix = isPowerShell(shell, platform) ? "& " : "";
  return `${prefix}${quotedExe}${argsPart} ${quotedFile}`;
}

export function getClearCommand(platform: NodeJS.Platform): string {
  return platform === "win32" ? "cls" : "clear";
}

/**
 * Strips single-line `//` comments outside single/double-quoted string literals.
 */
export function stripLineComment(line: string): string {
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    const prev = i > 0 ? line[i - 1] : "";

    if (ch === '"' && !inSingle && prev !== "\\") {
      inDouble = !inDouble;
    } else if (ch === "'" && !inDouble && prev !== "\\") {
      inSingle = !inSingle;
    } else if (
      ch === "/" &&
      line[i + 1] === "/" &&
      !inSingle &&
      !inDouble
    ) {
      return line.slice(0, i);
    }
  }

  return line;
}

function getOpenerForCloser(closer: string): string {
  const map: Record<string, string> = {
    finproceso: "proceso",
    finalgoritmo: "algoritmo",
    finfuncion: "funcion",
    "finfunción": "funcion",
    finsubproceso: "subproceso",
    finsi: "si",
    finmientras: "mientras",
    finpara: "para",
    finsegun: "segun",
    "finsegún": "segun",
    hastaque: "repetir",
  };
  return map[closer] || closer;
}

const CLOSER_REGEX =
  /^(fin\s*(?:proceso|algoritmo|funci[oó]n|sub\s*proceso|si|mientras|para|seg[uú]n)|hasta\s*que)\b/;

export function analyzeBlockDiagnostics(text: string): BlockDiagnostic[] {
  const diagnostics: BlockDiagnostic[] = [];
  const lines = text.split(/\r?\n/);
  const blockStack: { keyword: string; line: number }[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const withoutComment = stripLineComment(line).trim();
    const trimmed = withoutComment.toLowerCase();

    if (!trimmed) continue;

    if (/^(proceso|algoritmo)\b/.test(trimmed)) {
      blockStack.push({ keyword: trimmed.split(/\s|;/)[0], line: i });
    } else if (/^funci[oó]n\s+/.test(trimmed)) {
      blockStack.push({ keyword: "funcion", line: i });
    } else if (/^sub\s*proceso\s+/.test(trimmed)) {
      blockStack.push({ keyword: "subproceso", line: i });
    } else if (/^si\b/.test(trimmed) && /\bentonces\s*;?$/.test(trimmed)) {
      blockStack.push({ keyword: "si", line: i });
    } else if (/^mientras\b/.test(trimmed)) {
      blockStack.push({ keyword: "mientras", line: i });
    } else if (/^para\b/.test(trimmed)) {
      blockStack.push({ keyword: "para", line: i });
    } else if (/^repetir\s*;?$/.test(trimmed)) {
      blockStack.push({ keyword: "repetir", line: i });
    } else if (/^seg[uú]n\b/.test(trimmed)) {
      blockStack.push({ keyword: "segun", line: i });
    }

    const closerMatch = trimmed.match(CLOSER_REGEX);
    if (closerMatch) {
      const closer = closerMatch[1].replace(/\s+/g, "");
      const expectedOpener = getOpenerForCloser(closer);

      if (blockStack.length === 0) {
        diagnostics.push({
          line: i,
          length: line.length,
          message: `"${withoutComment}" sin bloque de apertura correspondiente`,
        });
      } else {
        const top = blockStack[blockStack.length - 1];
        if (top.keyword === expectedOpener) {
          blockStack.pop();
        } else {
          diagnostics.push({
            line: i,
            length: line.length,
            message: `Se esperaba cierre para "${top.keyword}" (línea ${top.line + 1}), pero se encontró "${withoutComment}"`,
          });
        }
      }
    }
  }

  for (const unclosed of blockStack) {
    diagnostics.push({
      line: unclosed.line,
      length: lines[unclosed.line].length,
      message: `Bloque "${unclosed.keyword}" sin cerrar`,
    });
  }

  return diagnostics;
}
