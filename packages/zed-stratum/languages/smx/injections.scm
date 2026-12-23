; Os trechos de lógica são um arquivo só, cortado pelas diretivas: por isso entram combinados.
((script) @injection.content
  (#set! injection.language "typescript")
  (#set! injection.combined))

((expression) @injection.content
  (#set! injection.language "typescript"))

((stylesheet) @injection.content
  (#set! injection.language "css"))
