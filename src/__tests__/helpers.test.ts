import { describe, it, expect } from "vitest";
import {
  analyzeBlockDiagnostics,
  buildRunCommand,
  getClearCommand,
  isPowerShell,
  stripLineComment,
} from "../helpers";

describe("isPowerShell & buildRunCommand", () => {
  it("detecta PowerShell en Windows y PowerShell Core multiplataforma", () => {
    expect(
      isPowerShell(
        "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
        "win32"
      )
    ).toBe(true);
    expect(isPowerShell("C:\\Program Files\\PowerShell\\7\\pwsh.exe", "win32")).toBe(
      true
    );
    expect(isPowerShell("/usr/bin/pwsh", "linux")).toBe(true);
    expect(isPowerShell("", "win32")).toBe(true);
  });

  it("no marca cmd.exe ni shells POSIX como PowerShell", () => {
    expect(isPowerShell("C:\\Windows\\System32\\cmd.exe", "win32")).toBe(false);
    expect(isPowerShell("/bin/bash", "linux")).toBe(false);
    expect(isPowerShell("/bin/zsh", "darwin")).toBe(false);
    expect(isPowerShell("", "linux")).toBe(false);
  });

  it("antepone '& ' y escapa argumentos en PowerShell para rutas con espacios o metacaracteres", () => {
    const cmd = buildRunCommand(
      "C:\\Program Files (x86)\\PSeInt\\pseint.exe",
      ["--nouser"],
      "C:\\Users\\LEITO\\Downloads\\$(evil)'s\\pruebas_VS_code.psc",
      "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
      "win32"
    );
    expect(cmd).toBe(
      "& 'C:\\Program Files (x86)\\PSeInt\\pseint.exe' '--nouser' 'C:\\Users\\LEITO\\Downloads\\$(evil)''s\\pruebas_VS_code.psc'"
    );
  });

  it("escapa con comillas simples en bash y dobles en cmd.exe", () => {
    expect(
      buildRunCommand(
        "/home/josu/.local/bin/pseint",
        ["--nouser"],
        "/tmp/$(whoami)/ejer'1.psc",
        "/bin/bash",
        "linux"
      )
    ).toBe("'/home/josu/.local/bin/pseint' '--nouser' '/tmp/$(whoami)/ejer'\\''1.psc'");

    expect(
      buildRunCommand(
        "C:\\Program Files (x86)\\PSeInt\\pseint.exe",
        [],
        "C:\\demo.psc",
        "C:\\Windows\\System32\\cmd.exe",
        "win32"
      )
    ).toBe('"C:\\Program Files (x86)\\PSeInt\\pseint.exe" "C:\\demo.psc"');
  });

  it("devuelve comando clear/cls correcto según plataforma", () => {
    expect(getClearCommand("win32")).toBe("cls");
    expect(getClearCommand("linux")).toBe("clear");
    expect(getClearCommand("darwin")).toBe("clear");
  });
});

describe("stripLineComment", () => {
  it("elimina comentarios // fuera de cadenas", () => {
    expect(stripLineComment("Si x > 0 Entonces // chequeo")).toBe(
      "Si x > 0 Entonces "
    );
    expect(stripLineComment('Escribir "http://ejemplo.com" // url')).toBe(
      'Escribir "http://ejemplo.com" '
    );
  });
});

describe("analyzeBlockDiagnostics", () => {
  it("acepta Algoritmo/FinAlgoritmo y cierres con espacio y acentos", () => {
    const code = [
      "Algoritmo Prueba",
      "  Si x > 0 Entonces // comentario en linea",
      "    Mientras x < 10 Hacer",
      "      Segun x Hacer",
      "        1: Escribir 1;",
      "      Fin Según",
      "    Fin Mientras",
      "  Fin Si",
      "  Repetir // inicio bucle",
      "    x <- x + 1;",
      "  Hasta Que x = 20",
      "Fin Algoritmo",
    ].join("\r\n");

    expect(analyzeBlockDiagnostics(code)).toEqual([]);
  });

  it("acepta Función/Fin Función y SubProceso/Fin SubProceso", () => {
    const code = [
      "Función r <- Doble(x)",
      "  r <- x * 2;",
      "Fin Función",
      "",
      "SubProceso Saludar()",
      '  Escribir "Hola";',
      "Fin SubProceso",
      "",
      "Proceso Principal",
      "  Saludar();",
      "Fin Proceso",
    ].join("\n");

    expect(analyzeBlockDiagnostics(code)).toEqual([]);
  });

  it("ignora palabras clave dentro de comentarios multilínea /* ... */", () => {
    const code = [
      "Algoritmo ConBloqueComentado",
      "  /*",
      "  Si x > 0 Entonces",
      "    Mientras y < 5 Hacer",
      "  */",
      '  Escribir "OK";',
      "FinAlgoritmo",
    ].join("\n");

    expect(analyzeBlockDiagnostics(code)).toEqual([]);
  });

  it("reporta bloque sin cerrar y cierre sin apertura", () => {
    const unclosed = "Algoritmo Test\n  Si x > 0 Entonces\nFinAlgoritmo";
    const diags = analyzeBlockDiagnostics(unclosed);
    expect(diags.length).toBeGreaterThanOrEqual(2);
    expect(diags.some((d) => d.message.includes('Se esperaba cierre para "si"'))).toBe(
      true
    );
    expect(diags.some((d) => d.message.includes('Bloque "si" sin cerrar'))).toBe(true);

    const strayCloser = "Fin Algoritmo";
    const strayDiags = analyzeBlockDiagnostics(strayCloser);
    expect(strayDiags).toHaveLength(1);
    expect(strayDiags[0].message).toContain("sin bloque de apertura");
  });
});
