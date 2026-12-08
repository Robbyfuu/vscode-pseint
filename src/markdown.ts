export interface MarkdownPseintBlock {
  startLine: number;
  endLine: number;
  code: string;
}

export interface MarkdownItLike {
  options: {
    highlight?: (str: string, lang: string, attrs: string) => string;
  };
  utils: {
    escapeHtml(str: string): string;
  };
}

const PSEINT_LANG_REGEX = /^(psc|pseint)$/i;

export function isPseintMarkdownLang(lang: string): boolean {
  const clean = lang.trim().split(/[\s:,{?]/)[0];
  return PSEINT_LANG_REGEX.test(clean);
}

export function prepareMarkdownSnippet(code: string): string {
  if (/^\s*(algoritmo|proceso|funci[oó]n|subproceso)\b/im.test(code)) {
    return code;
  }
  return `Algoritmo Snippet\n${code}\nFinAlgoritmo\n`;
}

export function parseMarkdownPseintBlocks(text: string): MarkdownPseintBlock[] {
  const lines = text.split(/\r?\n/);
  const blocks: MarkdownPseintBlock[] = [];

  interface OpenFence {
    startLine: number;
    prefix: string;
    fenceChar: string;
    fenceLen: number;
    isPseint: boolean;
    lines: string[];
  }

  let openFence: OpenFence | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (!openFence) {
      const openMatch = line.match(
        /^(\s*(?:>\s*)*)(`{3,}|~{3,})\s*([^\s`~:,{?]*)(.*)$/
      );
      if (openMatch) {
        const prefix = openMatch[1];
        const fence = openMatch[2];
        const lang = openMatch[3] || "";
        const rest = openMatch[4] || "";

        if (fence[0] === "`" && rest.includes("`")) {
          continue;
        }

        openFence = {
          startLine: i,
          prefix,
          fenceChar: fence[0],
          fenceLen: fence.length,
          isPseint: PSEINT_LANG_REGEX.test(lang),
          lines: [],
        };
      }
    } else {
      const closeRegex = new RegExp(
        `^\\s*(?:>\\s*)*${openFence.fenceChar}{${openFence.fenceLen},}\\s*$`
      );
      if (closeRegex.test(line)) {
        if (openFence.isPseint) {
          blocks.push({
            startLine: openFence.startLine,
            endLine: i,
            code: openFence.lines.join("\n"),
          });
        }
        openFence = null;
      } else if (openFence.isPseint) {
        let codeLine = line;
        if (openFence.prefix.includes(">")) {
          codeLine = codeLine.replace(/^\s*(?:>\s*)+/, "");
        }
        openFence.lines.push(codeLine);
      }
    }
  }

  return blocks;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const PSEINT_TOKEN_REGEX =
  /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(\b\d+(?:\.\d+)?\b)|(\b(?:Con\s+Paso|Hasta\s+Que|De\s+Otro\s+Modo|Limpiar\s+Pantalla|Borrar\s+Pantalla|Esperar\s+Tecla|Fin\s+(?:Algoritmo|Proceso|Funci[oó]n|SubProceso|Si|Para|Mientras|Seg[uú]n))\b)|(\b(?:Algoritmo|Proceso|Funci[oó]n|SubProceso|FinAlgoritmo|FinProceso|FinFunci[oó]n|FinSubProceso|Si|Entonces|SiNo|FinSi|Para|Hasta|Paso|FinPara|Mientras|Hacer|FinMientras|Repetir|HastaQue|Seg[uú]n|FinSeg[uú]n|Retornar|Devolver|Definir|Como|Dim|Dimensi[oó]n|Arreglo|Esperar|Segundos|Y|O|NO|MOD)\b)|(\b(?:Verdadero|Falso)\b)|(\b(?:Entero|Real|N[uú]mero|Car[aá]cter|Cadena|Texto|L[oó]gico)\b)|(\b(?:Escribir\s+Sin\s+Saltar|EscribirSinSaltar|Escribir|Imprimir|Leer|RC|RAIZ|ABS|TRUNC|REDON|REDONDAR|SEN|COS|TAN|ASEN|ACOS|ATAN|LN|EXP|LOG|LONGITUD|MAYUSCULAS|MINUSCULAS|SUBCADENA|CONCATENAR|CONVERTIRANUMERO|CONVERTIRCANUMERO|CONVERTIRASTRING|CONVERTIRATEXTO|ALEATORIO|AZAR)\b)/gi;

export function highlightPseintHtml(code: string): string {
  PSEINT_TOKEN_REGEX.lastIndex = 0;
  let out = "";
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = PSEINT_TOKEN_REGEX.exec(code)) !== null) {
    if (match.index > lastIndex) {
      out += escapeHtml(code.slice(lastIndex, match.index));
    }

    const token = escapeHtml(match[0]);
    let cls = "";
    if (match[1]) {
      cls = "hljs-comment";
    } else if (match[2]) {
      cls = "hljs-string";
    } else if (match[3]) {
      cls = "hljs-number";
    } else if (match[4] || match[5]) {
      cls = "hljs-keyword";
    } else if (match[6]) {
      cls = "hljs-literal";
    } else if (match[7]) {
      cls = "hljs-type";
    } else if (match[8]) {
      cls = "hljs-built_in";
    }

    out += cls ? `<span class="${cls}">${token}</span>` : token;
    lastIndex = PSEINT_TOKEN_REGEX.lastIndex;
  }

  if (lastIndex < code.length) {
    out += escapeHtml(code.slice(lastIndex));
  }

  return out;
}

export function extendMarkdownIt<T extends MarkdownItLike>(md: T): T {
  const prevHighlight = md.options.highlight;

  md.options.highlight = (str: string, lang: string, attrs: string): string => {
    if (lang && isPseintMarkdownLang(lang)) {
      return highlightPseintHtml(str);
    }
    if (prevHighlight) {
      return prevHighlight(str, lang, attrs);
    }
    return md.utils.escapeHtml(str);
  };

  return md;
}
