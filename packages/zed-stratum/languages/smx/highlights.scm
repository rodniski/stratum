(comment) @comment

; Seções e diretivas
"---" @punctuation.special

[
  "view"
  "style"
  "state"
  "derived"
  "ensure"
  "for"
  "in"
] @keyword

(state name: (identifier) @variable)
(derived name: (identifier) @variable)
(for_statement (identifier) @variable)
(type) @type

; Seletores
(tag_name) @tag
(component_name) @type
(class_name) @selector.class
(id_name) @selector.id

; Evento é ação, então tem a cor de palavra-chave
(attribute_name) @attribute
(event_name) @keyword

(string) @string
(escape_sequence) @string.escape

"=" @operator

[
  ","
  "."
  "#"
  ":"
] @punctuation.delimiter

[
  "{{"
  "}}"
  "{"
  "}"
  "("
  ")"
] @punctuation.bracket
