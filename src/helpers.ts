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

export function quoteShellArg(
  value: string,
  shell: string,
  platform: NodeJS.Platform
): string {
  if (isPowerShell(shell, platform)) {
    return `'${value.replace(/'/g, "''")}'`;
  }
  if (platform === "win32") {
    return `"${value.replace(/"/g, '\\"')}"`;
  }
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export function buildRunCommand(
  pseintPath: string,
  args: string[],
  filePath: string,
  shell: string,
  platform: NodeJS.Platform
): string {
  const quotedExe = quoteShellArg(pseintPath, shell, platform);
  const quotedFile = quoteShellArg(filePath, shell, platform);
  const quotedArgs = args.map((arg) => quoteShellArg(arg, shell, platform));
  const argsPart = quotedArgs.length > 0 ? ` ${quotedArgs.join(" ")}` : "";
  const prefix = isPowerShell(shell, platform) ? "& " : "";
  return `${prefix}${quotedExe}${argsPart} ${quotedFile}`;
}

export function getClearCommand(platform: NodeJS.Platform): string {
  return platform === "win32" ? "cls" : "clear";
}

/**
 * Strips `//` and `/* ... *\/` comments from a line while tracking block-comment
 * state across lines and ignoring comment markers inside string literals.
 */
export function stripCommentsFromLine(
  line: string,
  inBlockComment: boolean
): { text: string; inBlockComment: boolean } {
  let inSingle = false;
  let inDouble = false;
  let block = inBlockComment;
  let result = "";

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    const next = line[i + 1];

    if (block) {
      if (ch === "*" && next === "/") {
        block = false;
        i++;
      }
      continue;
    }

    const prev = i > 0 ? line[i - 1] : "";
    if (ch === '"' && !inSingle && prev !== "\\") {
      inDouble = !inDouble;
      result += ch;
    } else if (ch === "'" && !inDouble && prev !== "\\") {
      inSingle = !inSingle;
      result += ch;
    } else if (!inSingle && !inDouble && ch === "/" && next === "/") {
      break;
    } else if (!inSingle && !inDouble && ch === "/" && next === "*") {
      block = true;
      i++;
    } else {
      result += ch;
    }
  }

  return { text: result, inBlockComment: block };
}

/**
 * Strips single-line `//` comments outside single/double-quoted string literals.
 */
export function stripLineComment(line: string): string {
  return stripCommentsFromLine(line, false).text;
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
  /^(fin\s*(?:proceso|algoritmo|funci[oó]n|subproceso|si|mientras|para|seg[uú]n)|hasta\s*que)\b/;

export function analyzeBlockDiagnostics(text: string): BlockDiagnostic[] {
  const diagnostics: BlockDiagnostic[] = [];
  const lines = text.split(/\r?\n/);
  const blockStack: { keyword: string; line: number }[] = [];
  let inBlockComment = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const stripped = stripCommentsFromLine(line, inBlockComment);
    inBlockComment = stripped.inBlockComment;
    const withoutComment = stripped.text.trim();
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
