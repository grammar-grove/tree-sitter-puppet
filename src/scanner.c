#include "tree_sitter/array.h"
#include "tree_sitter/parser.h"

#include <string.h>
#include <wctype.h>

// Heredocs, from the Puppet language: `@(TAG)` or `@("TAG":syntax/escapes)` starts one, and its
// body begins on the next line. Several heredocs opened on one line have their bodies in order.
// The body ends at a line holding only the tag, optionally preceded by `|` (margin) and `-` (trim).
// A quoted tag enables interpolation; the switches after `/` enable escapes.

enum TokenType {
    HEREDOC_START,
    HEREDOC_BODY_START,
    HEREDOC_CONTENT,
    HEREDOC_END,
    LONE_DOLLAR,
    CALL_PAREN,
    VARIABLE_SEPARATOR,
    COMMENT,
    DOUBLE_STRING_CONTENT,
    SINGLE_STRING_CONTENT,
    ERROR_SENTINEL,
};

enum {
    INTERPOLATE = 1 << 0,
    ESCAPE_T = 1 << 1,
    ESCAPE_R = 1 << 2,
    ESCAPE_N = 1 << 3,
    ESCAPE_S = 1 << 4,
    ESCAPE_U = 1 << 5,
    ESCAPE_L = 1 << 6,
    ESCAPE_DOLLAR = 1 << 7,
    ESCAPE_ALL = ESCAPE_T | ESCAPE_R | ESCAPE_N | ESCAPE_S | ESCAPE_U | ESCAPE_L | ESCAPE_DOLLAR,
};

#define MAX_TAG_LENGTH 255

// The pending and open heredocs in declaration order, each stored as: level, open, split, flags,
// tag length, tag code points. The level is the number of heredoc bodies open where it was
// declared, so a heredoc declared inside an interpolation of a body is nested one deeper.
//
// A body starts on the line after its declaration even if a string or a block comment runs past
// that line. The scanner then lexes that token in two parts, around the body.
typedef struct {
    Array(uint8_t) heredocs;
    // A part of a string or comment has just ended its line: the next pending body starts here.
    bool body_due;
    // One more than the level of the block comment that a body interrupts, or 0.
    uint8_t comment;
} Scanner;

// The serialized `body_due` and `comment`.
#define HEADER_SIZE 2

// `split` says that the body interrupts a token, so that its end takes the line break with it.
enum { LEVEL, OPEN, SPLIT, FLAGS, LENGTH, RECORD_HEADER };

typedef struct {
    uint8_t flags;
    uint8_t length;
    int32_t tag[MAX_TAG_LENGTH];
} Heredoc;

static inline uint32_t record_size(const uint8_t *record) {
    return RECORD_HEADER + record[LENGTH] * (uint32_t)sizeof(int32_t);
}

// The number of heredoc bodies that are open.
static uint8_t depth_of(const Scanner *scanner) {
    uint8_t depth = 0;
    for (uint32_t i = 0; i < scanner->heredocs.size; i += record_size(&scanner->heredocs.contents[i])) {
        depth += scanner->heredocs.contents[i + OPEN];
    }
    return depth;
}

// The offset of the first record with this level and open state, or -1.
static int32_t find_record(const Scanner *scanner, uint8_t level, bool open) {
    for (uint32_t i = 0; i < scanner->heredocs.size; i += record_size(&scanner->heredocs.contents[i])) {
        const uint8_t *record = &scanner->heredocs.contents[i];
        if (record[LEVEL] == level && record[OPEN] == open) {
            return (int32_t)i;
        }
    }
    return -1;
}

static inline void advance(TSLexer *lexer) { lexer->advance(lexer, false); }

static inline void skip(TSLexer *lexer) { lexer->advance(lexer, true); }

static inline bool is_blank(int32_t c) { return c == ' ' || c == '\t'; }

static inline void skip_blanks(TSLexer *lexer) {
    while (is_blank(lexer->lookahead)) {
        advance(lexer);
    }
}

static inline bool at_line_end(TSLexer *lexer) {
    return lexer->lookahead == '\n' || lexer->lookahead == '\r' || lexer->eof(lexer);
}

// Whether `c` after a `$` makes it the start of a variable or `${`.
static inline bool follows_interpolation_dollar(int32_t c) {
    return c == '{' || c == '_' || c == ':' || (c < 128 && iswalnum(c));
}

static uint8_t escape_flag(int32_t c) {
    switch (c) {
        case 't': return ESCAPE_T;
        case 'r': return ESCAPE_R;
        case 'n': return ESCAPE_N;
        case 's': return ESCAPE_S;
        case 'u': return ESCAPE_U;
        case 'L': return ESCAPE_L;
        case '$': return ESCAPE_DOLLAR;
        default: return 0;
    }
}

// Lexes `@(...)` and queues the heredoc it declares.
static bool scan_start(Scanner *scanner, TSLexer *lexer) {
    Heredoc heredoc = {0};
    advance(lexer);
    if (lexer->lookahead != '(') {
        return false;
    }
    advance(lexer);
    skip_blanks(lexer);

    bool quoted = lexer->lookahead == '"';
    if (quoted) {
        heredoc.flags |= INTERPOLATE;
        advance(lexer);
    }
    while (!at_line_end(lexer)) {
        int32_t c = lexer->lookahead;
        if (quoted ? c == '"' : c == ':' || c == '/' || c == ')') {
            break;
        }
        if (heredoc.length == MAX_TAG_LENGTH) {
            return false;
        }
        heredoc.tag[heredoc.length++] = c;
        advance(lexer);
    }
    if (quoted) {
        if (lexer->lookahead != '"') {
            return false;
        }
        advance(lexer);
    }
    while (heredoc.length > 0 && is_blank(heredoc.tag[heredoc.length - 1])) {
        heredoc.length--;
    }
    if (heredoc.length == 0) {
        return false;
    }
    skip_blanks(lexer);

    if (lexer->lookahead == ':') {
        advance(lexer);
        while (!at_line_end(lexer) && lexer->lookahead != '/' && lexer->lookahead != ')') {
            advance(lexer);
        }
    }
    if (lexer->lookahead == '/') {
        advance(lexer);
        uint8_t escapes = 0;
        while (!at_line_end(lexer) && lexer->lookahead != ')') {
            uint8_t flag = escape_flag(lexer->lookahead);
            if (flag == 0 && !is_blank(lexer->lookahead)) {
                return false;
            }
            escapes |= flag;
            advance(lexer);
        }
        heredoc.flags |= escapes ? escapes : ESCAPE_ALL;
    }
    if (lexer->lookahead != ')') {
        return false;
    }
    advance(lexer);

    size_t size = RECORD_HEADER + heredoc.length * sizeof(int32_t);
    if (HEADER_SIZE + scanner->heredocs.size + size > TREE_SITTER_SERIALIZATION_BUFFER_SIZE) {
        return false;
    }
    // Read first: `array_push` grows the array before evaluating its argument on some compilers.
    uint8_t depth = depth_of(scanner);
    array_push(&scanner->heredocs, depth);
    array_push(&scanner->heredocs, 0);
    array_push(&scanner->heredocs, 0);
    array_push(&scanner->heredocs, heredoc.flags);
    array_push(&scanner->heredocs, heredoc.length);
    array_extend(&scanner->heredocs, heredoc.length * sizeof(int32_t), (const uint8_t *)heredoc.tag);
    lexer->result_symbol = HEREDOC_START;
    return true;
}

static void read_record(const Scanner *scanner, uint32_t offset, Heredoc *heredoc) {
    const uint8_t *record = &scanner->heredocs.contents[offset];
    heredoc->flags = record[FLAGS];
    heredoc->length = record[LENGTH];
    memcpy(heredoc->tag, record + RECORD_HEADER, heredoc->length * sizeof(int32_t));
}

static void remove_record(Scanner *scanner, uint32_t offset) {
    uint8_t *record = &scanner->heredocs.contents[offset];
    uint32_t size = record_size(record);
    memmove(record, record + size, scanner->heredocs.size - offset - size);
    scanner->heredocs.size -= size;
}

// Consumes a line up to its newline if it is the end marker of `heredoc`. On failure it has
// consumed only characters of that line, and `consumed` says whether there were any.
static bool scan_end_marker(const Heredoc *heredoc, TSLexer *lexer, bool *consumed) {
    *consumed = is_blank(lexer->lookahead) || lexer->lookahead == '|' ||
                (lexer->lookahead == '-' && heredoc->tag[0] != '-') || lexer->lookahead == heredoc->tag[0];
    skip_blanks(lexer);
    if (lexer->lookahead == '|') {
        advance(lexer);
        skip_blanks(lexer);
    }
    // A tag may itself start with `-`, so try the tag before reading `-` as the trim marker.
    if (lexer->lookahead == '-' && heredoc->tag[0] != '-') {
        advance(lexer);
        skip_blanks(lexer);
    }
    for (uint8_t i = 0; i < heredoc->length; i++) {
        if (lexer->lookahead != heredoc->tag[i]) {
            return false;
        }
        advance(lexer);
    }
    skip_blanks(lexer);
    return at_line_end(lexer);
}

// Returns a run of literal text, or the end marker when the body has no text left.
// `has_content` says that the caller has already consumed text of the current line.
static bool scan_body(Scanner *scanner, TSLexer *lexer, uint8_t depth, bool has_content) {
    int32_t offset = find_record(scanner, depth - 1, true);
    if (offset < 0) {
        return false;
    }
    Heredoc heredoc;
    read_record(scanner, offset, &heredoc);
    bool line_start = lexer->get_column(lexer) == 0;

    while (!lexer->eof(lexer)) {
        if (line_start) {
            lexer->mark_end(lexer);
            bool consumed = false;
            if (scan_end_marker(&heredoc, lexer, &consumed)) {
                if (has_content) {
                    lexer->result_symbol = HEREDOC_CONTENT;
                    return true;
                }
                // A heredoc declared in an interpolation of this body must have had its own.
                if (find_record(scanner, depth, false) >= 0) {
                    return false;
                }
                if (scanner->heredocs.contents[offset + SPLIT]) {
                    // The line break belongs to the body, not to the token it interrupts.
                    if (lexer->lookahead == '\r') {
                        advance(lexer);
                    }
                    if (lexer->lookahead == '\n') {
                        advance(lexer);
                    }
                }
                lexer->mark_end(lexer);
                bool split = scanner->heredocs.contents[offset + SPLIT];
                remove_record(scanner, offset);
                scanner->body_due = split && find_record(scanner, depth - 1, false) >= 0;
                lexer->result_symbol = HEREDOC_END;
                return true;
            }
            line_start = false;
            // Content must not be empty, or the parser would ask for it forever.
            has_content = has_content || consumed;
            continue;
        }

        lexer->mark_end(lexer);
        int32_t c = lexer->lookahead;
        if (c == '$' && (heredoc.flags & INTERPOLATE)) {
            advance(lexer);
            if (follows_interpolation_dollar(lexer->lookahead)) {
                break;
            }
        } else if (c == '\\' && (heredoc.flags & ESCAPE_ALL)) {
            advance(lexer);
            int32_t next = lexer->lookahead;
            uint8_t flag = next == '\n' || next == '\r' ? ESCAPE_L : escape_flag(next);
            if (next == '\\' || (heredoc.flags & flag)) {
                break;
            }
        } else {
            advance(lexer);
            line_start = c == '\n';
        }
        has_content = true;
    }

    if (lexer->eof(lexer)) {
        lexer->mark_end(lexer);
    }
    lexer->result_symbol = HEREDOC_CONTENT;
    return has_content;
}

// Lexes the part of a string up to and including a line break, while a heredoc awaits its body.
static bool scan_string_line(Scanner *scanner, TSLexer *lexer, int32_t quote) {
    bool has_content = false;
    while (!lexer->eof(lexer)) {
        int32_t c = lexer->lookahead;
        if (c == quote || (c == '$' && quote == '"')) {
            break;
        }
        lexer->mark_end(lexer);
        advance(lexer);
        if (c == '\\') {
            // An escape is left to the grammar, unless it is the line break itself.
            if (lexer->lookahead != '\n') {
                return has_content;
            }
            c = lexer->lookahead;
            advance(lexer);
        }
        has_content = true;
        if (c == '\n') {
            scanner->body_due = true;
            break;
        }
        lexer->mark_end(lexer);
    }
    if (scanner->body_due || lexer->eof(lexer) || lexer->lookahead == quote || lexer->lookahead == '$') {
        lexer->mark_end(lexer);
    }
    return has_content;
}

// Lexes a block comment from inside it to its end, or to a line break while a heredoc awaits its
// body. `split` says whether it stopped at the line break.
static bool scan_comment_rest(TSLexer *lexer, bool pending, bool *split) {
    while (!lexer->eof(lexer)) {
        int32_t c = lexer->lookahead;
        advance(lexer);
        if (c == '*' && lexer->lookahead == '/') {
            advance(lexer);
            return true;
        }
        if (c == '\n' && pending) {
            *split = true;
            return true;
        }
    }
    return false;
}

void *tree_sitter_puppet_external_scanner_create(void) { return ts_calloc(1, sizeof(Scanner)); }

void tree_sitter_puppet_external_scanner_destroy(void *payload) {
    Scanner *scanner = (Scanner *)payload;
    array_delete(&scanner->heredocs);
    ts_free(scanner);
}

unsigned tree_sitter_puppet_external_scanner_serialize(void *payload, char *buffer) {
    Scanner *scanner = (Scanner *)payload;
    if (scanner->heredocs.size == 0 && !scanner->body_due && scanner->comment == 0) {
        return 0;
    }
    buffer[0] = (char)scanner->body_due;
    buffer[1] = (char)scanner->comment;
    if (scanner->heredocs.size > 0) {
        memcpy(buffer + HEADER_SIZE, scanner->heredocs.contents, scanner->heredocs.size);
    }
    return HEADER_SIZE + scanner->heredocs.size;
}

void tree_sitter_puppet_external_scanner_deserialize(void *payload, const char *buffer, unsigned length) {
    Scanner *scanner = (Scanner *)payload;
    array_clear(&scanner->heredocs);
    scanner->body_due = false;
    scanner->comment = 0;
    if (length >= HEADER_SIZE) {
        scanner->body_due = buffer[0] != 0;
        scanner->comment = (uint8_t)buffer[1];
    }
    if (length > HEADER_SIZE) {
        array_extend(&scanner->heredocs, length - HEADER_SIZE, (const uint8_t *)buffer + HEADER_SIZE);
    }
}

bool tree_sitter_puppet_external_scanner_scan(void *payload, TSLexer *lexer, const bool *valid_symbols) {
    Scanner *scanner = (Scanner *)payload;
    if (valid_symbols[ERROR_SENTINEL]) {
        return false;
    }

    uint8_t depth = depth_of(scanner);
    bool in_body = depth > 0 && (valid_symbols[HEREDOC_CONTENT] || valid_symbols[HEREDOC_END]);
    int32_t next = find_record(scanner, depth, false);

    if (scanner->body_due && valid_symbols[HEREDOC_BODY_START] && next >= 0) {
        scanner->heredocs.contents[next + OPEN] = 1;
        scanner->heredocs.contents[next + SPLIT] = 1;
        scanner->body_due = false;
        lexer->result_symbol = HEREDOC_BODY_START;
        return true;
    }

    if (valid_symbols[VARIABLE_SEPARATOR] && lexer->lookahead == ':') {
        advance(lexer);
        if (lexer->lookahead == ':') {
            advance(lexer);
            lexer->mark_end(lexer);
            if (lexer->lookahead == '_' || (lexer->lookahead < 128 && iswalnum(lexer->lookahead))) {
                lexer->result_symbol = VARIABLE_SEPARATOR;
                return true;
            }
        }
        // Not a separator. In a heredoc body the colons begin its text.
        return in_body && scan_body(scanner, lexer, depth, true);
    }

    if (in_body) {
        return scan_body(scanner, lexer, depth, false);
    }

    // Checked before any whitespace is skipped: inside a string or comment, whitespace is content.
    if (next >= 0 && (valid_symbols[DOUBLE_STRING_CONTENT] || valid_symbols[SINGLE_STRING_CONTENT])) {
        bool is_double = valid_symbols[DOUBLE_STRING_CONTENT];
        int32_t c = lexer->lookahead;
        if (c != (is_double ? '"' : '\'') && !(c == '$' && is_double)) {
            lexer->result_symbol = is_double ? DOUBLE_STRING_CONTENT : SINGLE_STRING_CONTENT;
            return scan_string_line(scanner, lexer, is_double ? '"' : '\'');
        }
    }
    if (scanner->comment == depth + 1 && valid_symbols[COMMENT]) {
        bool split = false;
        if (!scan_comment_rest(lexer, next >= 0, &split)) {
            return false;
        }
        scanner->body_due = split;
        scanner->comment = split ? scanner->comment : 0;
        lexer->result_symbol = COMMENT;
        return true;
    }
    if (valid_symbols[LONE_DOLLAR] && lexer->lookahead == '$') {
        advance(lexer);
        lexer->result_symbol = LONE_DOLLAR;
        return !follows_interpolation_dollar(lexer->lookahead);
    }

    if (!valid_symbols[HEREDOC_BODY_START]) {
        next = -1;
    }
    bool new_line = false;
    while (iswspace(lexer->lookahead)) {
        bool newline = lexer->lookahead == '\n';
        new_line = new_line || newline;
        skip(lexer);
        if (next >= 0 && newline) {
            lexer->mark_end(lexer);
            scanner->heredocs.contents[next + OPEN] = 1;
            lexer->result_symbol = HEREDOC_BODY_START;
            return true;
        }
    }
    // The file ends before the body: open it, so that its missing end is an error.
    if (next >= 0 && lexer->eof(lexer)) {
        scanner->heredocs.contents[next + OPEN] = 1;
        lexer->result_symbol = HEREDOC_BODY_START;
        return true;
    }

    if (valid_symbols[CALL_PAREN] && !new_line && lexer->lookahead == '(') {
        advance(lexer);
        lexer->result_symbol = CALL_PAREN;
        return true;
    }
    // A block comment that runs past the line while a heredoc awaits its body.
    if (next >= 0 && valid_symbols[COMMENT] && lexer->lookahead == '/') {
        advance(lexer);
        if (lexer->lookahead != '*') {
            return false;
        }
        advance(lexer);
        bool split = false;
        if (!scan_comment_rest(lexer, true, &split) || !split) {
            return false;
        }
        scanner->body_due = true;
        scanner->comment = depth + 1;
        lexer->result_symbol = COMMENT;
        return true;
    }
    if (valid_symbols[HEREDOC_START] && lexer->lookahead == '@') {
        return scan_start(scanner, lexer);
    }
    return false;
}
