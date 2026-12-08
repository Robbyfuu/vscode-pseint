import { describe, it, expect } from "vitest";
import {
  escapeHtml,
  extendMarkdownIt,
  highlightPseintHtml,
  isPseintMarkdownLang,
  parseMarkdownPseintBlocks,
  prepareMarkdownSnippet,
  type MarkdownItLike,
} from "../markdown";

describe("isPseintMarkdownLang", () => {
  it("reconoce psc y pseint sin importar mayúsculas", () => {
    expect(isPseintMarkdownLang("psc")).toBe(true);
    expect(isPseintMarkdownLang("PSC")).toBe(true);
    expect(isPseintMarkdownLang("pseint")).toBe(true);
    expect(isPseintMarkdownLang("PSeInt")).toBe(true);
  });

  it("reconoce indicadores con atributos adicionales", () => {
    expect(isPseintMarkdownLang('psc title="ejemplo"')).toBe(true);
    expect(isPseintMarkdownLang('psc{title="ejemplo"}')).toBe(true);
    expect(isPseintMarkdownLang("pseint:demo")).toBe(true);
  });

  it("rechaza otros lenguajes", () => {
    expect(isPseintMarkdownLang("javascript")).toBe(false);
    expect(isPseintMarkdownLang("python")).toBe(false);
    expect(isPseintMarkdownLang("")).toBe(false);
    expect(isPseintMarkdownLang("pscript")).toBe(false);
    expect(isPseintMarkdownLang("pseudocodigo")).toBe(false);
    expect(isPseintMarkdownLang("pseudocódigo")).toBe(false);
  });
});

describe("parseMarkdownPseintBlocks", () => {
  it("extrae bloques con backticks, tildes, atributos y citas", () => {
    const md = [
      "# Ejercicios",
      "",
      "Inline ```psc``` no debe abrir bloque.",
      "",
      "```psc",
      "Algoritmo Saludo",
      '    Escribir "Hola";',
      "FinAlgoritmo",
      "```",
      "",
      '~~~pseint{title="frag"}',
      "Escribir 1 + 2;",
      "~~~",
      "",
      "```js",
      "console.log(1);",
      "```",
      "",
      "````markdown",
      "```psc",
      'Escribir "anidado";',
      "```",
      "````",
      "",
      "> ```pseint",
      '> Escribir "En cita";',
      "> ```",
    ].join("\n");

    const blocks = parseMarkdownPseintBlocks(md);
    expect(blocks).toHaveLength(3);

    expect(blocks[0]).toEqual({
      startLine: 4,
      endLine: 8,
      code: 'Algoritmo Saludo\n    Escribir "Hola";\nFinAlgoritmo',
    });

    expect(blocks[1]).toEqual({
      startLine: 10,
      endLine: 12,
      code: "Escribir 1 + 2;",
    });

    expect(blocks[2]).toEqual({
      startLine: 24,
      endLine: 26,
      code: 'Escribir "En cita";',
    });
  });

  it("ignora bloques sin cerrar", () => {
    const md = "```psc\nEscribir 1;";
    expect(parseMarkdownPseintBlocks(md)).toEqual([]);
  });
});

describe("prepareMarkdownSnippet", () => {
  it("mantiene intactos programas completos con Algoritmo o Proceso", () => {
    const algo = 'Algoritmo Demo\n  Escribir "Hola";\nFinAlgoritmo';
    expect(prepareMarkdownSnippet(algo)).toBe(algo);

    const proc = 'Proceso Demo\n  Escribir "Hola";\nFinProceso';
    expect(prepareMarkdownSnippet(proc)).toBe(proc);
  });

  it("mantiene intactas declaraciones de Funcion o SubProceso", () => {
    const fn = "Función r <- Doble(x)\n  r <- x * 2;\nFinFunción";
    expect(prepareMarkdownSnippet(fn)).toBe(fn);

    const sub = 'SubProceso Saludar()\n  Escribir "Hola";\nFinSubProceso';
    expect(prepareMarkdownSnippet(sub)).toBe(sub);
  });

  it("envuelve fragmentos sueltos en Algoritmo Snippet", () => {
    const frag = 'Definir x Como Entero;\nx <- 5;\nEscribir x;';
    expect(prepareMarkdownSnippet(frag)).toBe(
      `Algoritmo Snippet\n${frag}\nFinAlgoritmo\n`
    );
  });
});

describe("highlightPseintHtml & extendMarkdownIt", () => {
  it("escapa HTML peligroso correctamente", () => {
    expect(escapeHtml('a <- b & c < d > "e"')).toBe(
      "a &lt;- b &amp; c &lt; d &gt; &quot;e&quot;"
    );
  });

  it("resalta comentarios, cadenas, números, palabras clave, tipos y builtins", () => {
    const code = [
      "// saludo",
      "Algoritmo HolaMundo",
      "    Limpiar Pantalla",
      "    Definir ok Como Lógico",
      "    ok <- Verdadero",
      "    Si 1 <= 2 Entonces",
      '        Escribir Sin Saltar "Hola Mundo!"',
      "        Esperar Tecla",
      "    FinSi",
      "FinAlgoritmo",
    ].join("\n");

    const html = highlightPseintHtml(code);
    expect(html).toContain('<span class="hljs-comment">// saludo</span>');
    expect(html).toContain('<span class="hljs-keyword">Algoritmo</span>');
    expect(html).toContain('<span class="hljs-keyword">Limpiar Pantalla</span>');
    expect(html).toContain('<span class="hljs-keyword">Definir</span>');
    expect(html).toContain('<span class="hljs-type">Lógico</span>');
    expect(html).toContain('<span class="hljs-literal">Verdadero</span>');
    expect(html).toContain('<span class="hljs-number">1</span>');
    expect(html).toContain("&lt;=");
    expect(html).toContain(
      '<span class="hljs-built_in">Escribir Sin Saltar</span>'
    );
    expect(html).toContain('<span class="hljs-keyword">Esperar Tecla</span>');
    expect(html).toContain(
      '<span class="hljs-string">&quot;Hola Mundo!&quot;</span>'
    );
  });

  it("delega otros lenguajes al resaltador anterior en extendMarkdownIt", () => {
    const md: MarkdownItLike = {
      options: {
        highlight: (str, lang) => `[prev:${lang}]${str}`,
      },
      utils: {
        escapeHtml: (s) => `escaped:${s}`,
      },
    };

    extendMarkdownIt(md);

    expect(md.options.highlight!('Escribir "x"', "psc", "")).toContain(
      "hljs-built_in"
    );
    expect(md.options.highlight!("const x = 1;", "ts", "")).toBe(
      "[prev:ts]const x = 1;"
    );
  });
});
