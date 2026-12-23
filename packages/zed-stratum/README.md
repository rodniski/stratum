# Stratum para o Zed

Extensão do Zed que colore arquivos `.smx`. Traz também o tema Stratum e um ícone pros arquivos `.smx`.

## Instalar

1. No Zed, abra `ctrl-shift-p` e rode `zed: install dev extension`.
2. Escolha esta pasta, `packages/zed-stratum`. Na primeira vez, o Zed baixa o compilador da gramática.
3. Pra usar o tema, rode `theme selector: toggle` e escolha Stratum.
4. Pra usar o ícone, rode `icon theme selector: toggle` e escolha Stratum.

## Mudar a gramática

`grammar/src/scanner.c` repete regras de `packages/stratum/src/vite/smx-compiler.ts`. Se mudar uma, mude a outra.

O Zed lê a gramática do commit indicado em `rev`, no `extension.toml`, e ignora o que não foi commitado:

1. Edite `grammar/grammar.js` ou `grammar/src/scanner.c`.
2. Dentro de `grammar`, rode `bunx tree-sitter-cli@0.27.3 generate --abi 14`.
3. Rode `bunx tree-sitter-cli@0.27.3 test`. No Windows sem Visual Studio, defina `CC=gcc` antes.
4. Commite a gramática.
5. Copie o hash desse commit pra `rev` e commite o `extension.toml`.
6. Na página de extensões do Zed, clique em Rebuild.

Mudança em `languages`, `themes` ou `icons` só precisa do Rebuild.

O `repository` do `extension.toml` é um caminho desta máquina, porque o Stratum ainda não tem remote. Quando tiver,
troque pela URL do GitHub.
