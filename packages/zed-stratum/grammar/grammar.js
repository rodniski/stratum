/**
 * Gramática Tree-sitter do `.smx`.
 *
 * Só conhece o que é próprio do formato. TypeScript e CSS saem como texto cru (`script`, `expression`,
 * `stylesheet`) e o editor os colore por injeção. O que exige olhar adiante fica em `src/scanner.c`, que repete
 * as regras de `packages/stratum/src/vite/view-parser.ts`: mudou lá, muda aqui.
 */
module.exports = grammar({
  name: "smx",

  externals: ($) => [
    $.script,
    $._state,
    $._derived,
    $._ensure,
    $._same_line,
    $._block_open,
    $._expression_open,
    $._braces_open,
    $._attribute_open,
    $._for_source,
    $._raw_text,
    $._bare_value,
    $._error_sentinel,
  ],

  extras: ($) => [/\s/, $.comment],

  rules: {
    source_file: ($) => seq(optional($.frontmatter), repeat(choice($.view, $.style))),

    comment: () => token(seq("//", /[^\r\n]*/)),

    // --- lógica ---
    frontmatter: ($) =>
      seq("---", repeat(choice($.script, $.state, $.derived, $.ensure)), "---"),

    state: ($) =>
      seq(
        alias($._state, "state"),
        field("name", $.identifier),
        optional(seq(":", field("type", $.type))),
        "=",
        field("value", alias($._line_expression, $.expression)),
      ),
    derived: ($) =>
      seq(
        alias($._derived, "derived"),
        field("name", $.identifier),
        "=",
        field("value", alias($._line_expression, $.expression)),
      ),
    ensure: ($) =>
      seq(alias($._ensure, "ensure"), field("value", alias($._line_expression, $.expression))),

    identifier: () => /[a-zA-Z_$][a-zA-Z0-9_$]*/,
    type: () => /[^=\s][^=\r\n]*/,
    // Diretiva cabe em uma linha, como no compilador.
    _line_expression: () => /[^\s][^\r\n]*/,

    // --- view ---
    view: ($) => seq("view", "{", repeat($._node), "}"),

    _node: ($) => choice($.for_statement, $.element, $.string, $.expression_container),

    for_statement: ($) =>
      seq(
        "for",
        field("item", $.identifier),
        optional(seq(",", field("index", $.identifier))),
        "in",
        field("list", alias($._for_source, $.expression)),
        $.block,
      ),

    // Sem atributos, o corpo pode vir na linha de baixo. Com atributos, só na mesma linha.
    element: ($) =>
      prec.right(
        seq(
          $._selector,
          choice(
            seq($.attributes, optional(seq($._same_line, $._body))),
            optional($._body),
          ),
        ),
      ),

    _body: ($) => choice($.string, $.block, $.expression_container),

    _selector: ($) =>
      prec.right(
        seq(
          choice(
            field("name", choice($.tag_name, $.component_name)),
            seq(".", $.class_name),
            seq("#", $.id_name),
          ),
          repeat(
            choice(
              seq(alias(token.immediate(prec(1, ".")), "."), $.class_name),
              seq(alias(token.immediate(prec(1, "#")), "#"), $.id_name),
            ),
          ),
        ),
      ),

    tag_name: () => /[a-z][a-zA-Z0-9-]*/,
    component_name: () => /[A-Z][a-zA-Z0-9-]*/,
    class_name: () => token.immediate(/[a-zA-Z0-9_-]+/),
    id_name: () => token.immediate(/[a-zA-Z0-9_-]+/),

    attributes: ($) => seq("(", repeat(seq($.attribute, optional(","))), ")"),
    attribute: ($) =>
      seq(
        field("name", choice($.event_name, $.attribute_name)),
        optional(
          seq(
            "=",
            field(
              "value",
              choice($.string, $.attribute_expression, alias($._bare_value, $.expression)),
            ),
          ),
        ),
      ),
    attribute_name: () => /[a-zA-Z0-9_:@.-]+/,
    event_name: () => token(prec(1, /(@|on:)[a-zA-Z0-9_:@.-]+/)),

    block: ($) => seq(alias($._block_open, "{"), repeat($._node), "}"),
    // A forma com uma chave só está de saída; o compilador avisa.
    expression_container: ($) =>
      choice(
        seq(alias($._braces_open, "{{"), optional(alias($._raw_text, $.expression)), "}}"),
        seq(alias($._expression_open, "{"), optional(alias($._raw_text, $.expression)), "}"),
      ),
    attribute_expression: ($) =>
      seq(alias($._attribute_open, "{"), optional(alias($._raw_text, $.expression)), "}"),

    string: ($) =>
      choice(
        seq('"', repeat(choice(token.immediate(prec(1, /[^"\\]+/)), $.escape_sequence)), token.immediate('"')),
        seq("'", repeat(choice(token.immediate(prec(1, /[^'\\]+/)), $.escape_sequence)), token.immediate("'")),
      ),
    escape_sequence: () => token.immediate(/\\(.|\r?\n)/),

    // --- estilo ---
    style: ($) => seq("style", "{", optional(alias($._raw_text, $.stylesheet)), "}"),
  },
});
