// Scanner do `.smx`: tudo que depende de olhar adiante ou de equilibrar chaves.
// Repete as regras de `view-parser.ts` e `smx-compiler.ts`. Sem estado e sem libc, pra caber no wasm do Zed.

#include "tree_sitter/parser.h"

enum TokenType {
  SCRIPT,
  STATE,
  DERIVED,
  ENSURE,
  SAME_LINE,
  BLOCK_OPEN,
  EXPRESSION_OPEN,
  BRACES_OPEN,
  ATTRIBUTE_OPEN,
  FOR_SOURCE,
  RAW_TEXT,
  BARE_VALUE,
  ERROR_SENTINEL,
};

void *tree_sitter_smx_external_scanner_create(void) { return 0; }
void tree_sitter_smx_external_scanner_destroy(void *payload) { (void)payload; }
unsigned tree_sitter_smx_external_scanner_serialize(void *payload, char *buffer) {
  (void)payload;
  (void)buffer;
  return 0;
}
void tree_sitter_smx_external_scanner_deserialize(void *payload, const char *buffer, unsigned length) {
  (void)payload;
  (void)buffer;
  (void)length;
}

static inline void advance(TSLexer *lexer) { lexer->advance(lexer, false); }
static inline void skip(TSLexer *lexer) { lexer->advance(lexer, true); }

static inline bool is_blank(int32_t c) { return c == ' ' || c == '\t' || c == '\r'; }
static inline bool is_space(int32_t c) { return is_blank(c) || c == '\n' || c == '\f' || c == '\v' || c == 0xA0 || c == 0xFEFF; }
static inline bool is_lower(int32_t c) { return c >= 'a' && c <= 'z'; }
static inline bool is_upper(int32_t c) { return c >= 'A' && c <= 'Z'; }
static inline bool is_digit(int32_t c) { return c >= '0' && c <= '9'; }
static inline bool is_quote(int32_t c) { return c == '"' || c == '\'' || c == '`'; }
static inline bool is_ident_start(int32_t c) { return is_lower(c) || is_upper(c) || c == '_' || c == '$'; }
static inline bool is_ident(int32_t c) { return is_ident_start(c) || is_digit(c); }
static inline bool is_class_char(int32_t c) { return is_lower(c) || is_upper(c) || is_digit(c) || c == '_' || c == '-'; }

static bool equals(const char *a, const char *b) {
  while (*a && *a == *b) {
    a++;
    b++;
  }
  return *a == *b;
}

static inline bool at_line_end(TSLexer *lexer) { return lexer->eof(lexer) || lexer->lookahead == '\n'; }

static bool skip_blanks(TSLexer *lexer) {
  bool any = false;
  while (is_blank(lexer->lookahead)) {
    advance(lexer);
    any = true;
  }
  return any;
}

// As três regexes de diretiva de `transformScript`, a partir do fim da palavra.
static bool directive_follows(TSLexer *lexer, enum TokenType kind) {
  if (!skip_blanks(lexer)) return false;
  if (kind == ENSURE) return !at_line_end(lexer);

  if (!is_ident_start(lexer->lookahead)) return false;
  while (is_ident(lexer->lookahead)) advance(lexer);
  skip_blanks(lexer);

  if (kind == STATE && lexer->lookahead == ':') {
    advance(lexer);
    skip_blanks(lexer);
    if (at_line_end(lexer) || lexer->lookahead == '=') return false;
    while (!at_line_end(lexer) && lexer->lookahead != '=') advance(lexer);
  }
  if (lexer->lookahead != '=') return false;
  advance(lexer);
  skip_blanks(lexer);
  return !at_line_end(lexer);
}

// Junta linhas de TypeScript até a próxima diretiva ou o `---` de fechamento, que só vale na coluna zero.
static bool scan_script(TSLexer *lexer) {
  bool content = false;
  bool line_start = lexer->get_column(lexer) == 0;

  while (!lexer->eof(lexer)) {
    if (line_start && lexer->lookahead == '-') {
      int dashes = 0;
      while (lexer->lookahead == '-' && dashes < 3) {
        advance(lexer);
        dashes++;
      }
      if (dashes == 3) break;
      content = true;
      lexer->mark_end(lexer);
    }
    line_start = false;

    while (is_blank(lexer->lookahead)) content ? advance(lexer) : skip(lexer);

    if (is_ident_start(lexer->lookahead)) {
      char word[8] = {0};
      unsigned length = 0;
      while (is_ident(lexer->lookahead)) {
        if (length < 7) word[length] = (char)lexer->lookahead;
        length++;
        advance(lexer);
      }
      enum TokenType kind = SCRIPT;
      if (length == 5 && equals(word, "state")) kind = STATE;
      else if (length == 7 && equals(word, "derived")) kind = DERIVED;
      else if (length == 6 && equals(word, "ensure")) kind = ENSURE;

      if (kind != SCRIPT) {
        if (!content) lexer->mark_end(lexer);
        if (directive_follows(lexer, kind)) {
          lexer->result_symbol = content ? SCRIPT : kind;
          return true;
        }
      }
      content = true;
      lexer->mark_end(lexer);
    }

    while (!at_line_end(lexer)) {
      bool blank = is_blank(lexer->lookahead);
      advance(lexer);
      if (!blank) {
        content = true;
        lexer->mark_end(lexer);
      }
    }
    if (lexer->lookahead == '\n') {
      content ? advance(lexer) : skip(lexer);
      line_start = true;
    }
  }

  lexer->result_symbol = SCRIPT;
  return content;
}

// Uma volta de `closingBrace`: consome um caractere, ou um comentário inteiro, e atualiza string e profundidade.
// `previous` é o caractere anterior: `//` só abre comentário depois de espaço ou chave.
static void step_balanced(TSLexer *lexer, int32_t *quote, unsigned *depth, int32_t *previous) {
  int32_t c = lexer->lookahead;
  int32_t before = *previous;
  *previous = c;
  if (!*quote && c == '/') {
    advance(lexer);
    if (lexer->lookahead == '*') {
      advance(lexer);
      int32_t last = 0;
      while (!lexer->eof(lexer) && !(last == '*' && lexer->lookahead == '/')) {
        last = lexer->lookahead;
        advance(lexer);
      }
      if (!lexer->eof(lexer)) advance(lexer);
    } else if (lexer->lookahead == '/' && (is_space(before) || before == '{' || before == '}')) {
      while (!at_line_end(lexer)) advance(lexer);
    }
    return;
  }
  if (*quote) {
    if (c == '\\') {
      advance(lexer);
      if (lexer->eof(lexer)) return;
    } else if (c == *quote) {
      *quote = 0;
    }
  } else if (is_quote(c)) {
    *quote = c;
  } else if (c == '{') {
    (*depth)++;
  } else if (c == '}') {
    (*depth)--;
  }
  advance(lexer);
}

static bool scan_raw_text(TSLexer *lexer) {
  while (is_space(lexer->lookahead)) skip(lexer);
  bool content = false;
  int32_t quote = 0;
  int32_t previous = '{';
  unsigned depth = 1;
  while (!lexer->eof(lexer)) {
    if (!quote && depth == 1 && lexer->lookahead == '}') break;
    bool space = is_space(lexer->lookahead);
    step_balanced(lexer, &quote, &depth, &previous);
    if (!space) {
      content = true;
      lexer->mark_end(lexer);
    }
  }
  lexer->result_symbol = RAW_TEXT;
  return content;
}

// Valor sem aspas nem chaves em `parseAttrList`: vai até `,` ou `)` fora de parênteses.
static bool scan_bare_value(TSLexer *lexer) {
  bool content = false;
  unsigned parens = 0;
  while (!lexer->eof(lexer)) {
    int32_t c = lexer->lookahead;
    if (parens == 0 && (c == ',' || c == ')')) break;
    if (c == '(') parens++;
    else if (c == ')') parens--;
    advance(lexer);
    if (!is_space(c)) {
      content = true;
      lexer->mark_end(lexer);
    }
  }
  lexer->result_symbol = BARE_VALUE;
  return content;
}

// A lista de um `for`: até a primeira `{` fora de parênteses, colchetes e texto.
static bool scan_for_source(TSLexer *lexer) {
  while (is_space(lexer->lookahead)) skip(lexer);
  bool content = false;
  unsigned nesting = 0;
  int32_t quote = 0;
  while (!lexer->eof(lexer)) {
    int32_t c = lexer->lookahead;
    if (quote) {
      if (c == '\\') advance(lexer);
      else if (c == quote) quote = 0;
    } else if (is_quote(c)) {
      quote = c;
    } else if (c == '{' && nesting == 0) {
      break;
    } else if (c == '(' || c == '[' || c == '{') {
      nesting++;
    } else if ((c == ')' || c == ']' || c == '}') && nesting > 0) {
      nesting--;
    }
    if (lexer->eof(lexer)) break;
    advance(lexer);
    if (!is_space(c)) {
      content = true;
      lexer->mark_end(lexer);
    }
  }
  lexer->result_symbol = FOR_SOURCE;
  return content;
}

static const char *const HTML_TAGS[] = {
    "div", "span", "p", "a", "h1", "h2", "h3", "h4", "h5", "h6",
    "header", "footer", "main", "nav", "section", "article", "aside",
    "ul", "ol", "li", "button", "input", "label", "form", "canvas",
    "img", "figure", "figcaption", "code", "pre", "strong", "em", "small",
    "time", "hr", "br", "dl", "dt", "dd", "table", "tr", "td", "th",
};

// `looksLikeChildBlock`: depois de um elemento, `{` abre filhos ou uma expressão?
static bool looks_like_child_block(TSLexer *lexer) {
  while (is_space(lexer->lookahead)) advance(lexer);
  int32_t c = lexer->lookahead;

  if (c == '}' || c == '{' || c == '.' || c == '#') return true;
  if (c == '/') {
    advance(lexer);
    return lexer->lookahead == '/';
  }

  // Texto na frente só abre filhos se o bloco tiver mais de uma linha.
  if (c == '"' || c == '\'') {
    int32_t quote = 0;
    int32_t previous = '{';
    unsigned depth = 1;
    bool newline = false;
    while (!lexer->eof(lexer)) {
      if (!quote && depth == 1 && lexer->lookahead == '}') return false;
      if (lexer->lookahead == '\n') newline = true;
      else if (newline && !is_space(lexer->lookahead)) return true;
      step_balanced(lexer, &quote, &depth, &previous);
    }
    return false;
  }

  if (is_upper(c)) {
    while (is_lower(lexer->lookahead) || is_upper(lexer->lookahead) || is_digit(lexer->lookahead)) advance(lexer);
    while (is_space(lexer->lookahead)) advance(lexer);
    c = lexer->lookahead;
    return c == '(' || c == '{' || c == '}';
  }

  if (is_lower(c)) {
    char word[12] = {0};
    unsigned length = 0;
    while (is_lower(lexer->lookahead) || is_digit(lexer->lookahead) || lexer->lookahead == '-') {
      if (length < 11) word[length] = (char)lexer->lookahead;
      length++;
      advance(lexer);
    }
    if (equals(word, "for") && is_space(lexer->lookahead)) {
      while (is_space(lexer->lookahead)) advance(lexer);
      return is_ident_start(lexer->lookahead);
    }
    bool known = false;
    for (unsigned i = 0; length < 11 && i < sizeof(HTML_TAGS) / sizeof(HTML_TAGS[0]); i++) {
      if (equals(word, HTML_TAGS[i])) known = true;
    }
    if (!known) {
      // Nome seguido de aspas ou de chave nunca é JS, fora estes três operadores.
      if (equals(word, "typeof") || equals(word, "void") || equals(word, "await")) return false;
      while (lexer->lookahead == '.' || lexer->lookahead == '#') {
        advance(lexer);
        if (!is_class_char(lexer->lookahead)) return false;
        while (is_class_char(lexer->lookahead)) advance(lexer);
      }
      while (is_space(lexer->lookahead)) advance(lexer);
      c = lexer->lookahead;
      return c == '"' || c == '\'' || c == '{';
    }
    if (lexer->lookahead == '.' || lexer->lookahead == '#') {
      advance(lexer);
      return is_class_char(lexer->lookahead);
    }
    while (is_space(lexer->lookahead)) advance(lexer);
    c = lexer->lookahead;
    if (c == '(') {
      // Parênteses vazios são chamada: `label()` é o sinal, não a tag.
      advance(lexer);
      while (is_space(lexer->lookahead)) advance(lexer);
      return lexer->lookahead != ')';
    }
    return c == '{' || c == '"' || c == '\'';
  }
  return false;
}

bool tree_sitter_smx_external_scanner_scan(void *payload, TSLexer *lexer, const bool *valid) {
  (void)payload;
  // Em recuperação de erro o Tree-sitter marca tudo como válido; aí quem decide é o lexer comum.
  if (valid[ERROR_SENTINEL]) return false;

  if (valid[SCRIPT]) return scan_script(lexer);
  if (valid[RAW_TEXT]) return scan_raw_text(lexer);
  if (valid[FOR_SOURCE]) return scan_for_source(lexer);

  if (valid[SAME_LINE]) {
    while (lexer->lookahead == ' ' || lexer->lookahead == '\t') skip(lexer);
    int32_t c = lexer->lookahead;
    if (c == '"' || c == '\'' || c == '{') {
      lexer->mark_end(lexer);
      lexer->result_symbol = SAME_LINE;
      return true;
    }
  }

  if (valid[BLOCK_OPEN] || valid[EXPRESSION_OPEN] || valid[ATTRIBUTE_OPEN] || valid[BARE_VALUE]) {
    while (is_space(lexer->lookahead)) skip(lexer);
    if (lexer->lookahead == '{') {
      advance(lexer);
      lexer->mark_end(lexer);
      if (valid[ATTRIBUTE_OPEN]) {
        lexer->result_symbol = ATTRIBUTE_OPEN;
        return true;
      }
      // Depois da lista de um `for` só cabe o bloco.
      if (!valid[EXPRESSION_OPEN]) {
        lexer->result_symbol = BLOCK_OPEN;
        return true;
      }
      if (lexer->lookahead == '{') {
        advance(lexer);
        lexer->mark_end(lexer);
        lexer->result_symbol = BRACES_OPEN;
        return true;
      }
      lexer->result_symbol = valid[BLOCK_OPEN] && looks_like_child_block(lexer) ? BLOCK_OPEN : EXPRESSION_OPEN;
      return true;
    }
    if (valid[BARE_VALUE] && lexer->lookahead != '"' && lexer->lookahead != '\'') return scan_bare_value(lexer);
  }
  return false;
}
