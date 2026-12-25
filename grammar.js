/**
 * @file Puppet grammar for tree-sitter
 * @author Amaan Qureshi <amaanq12@gmail.com>
 * @license MIT
 */

/// <reference types="tree-sitter-cli/dsl" />
// @ts-check

const PREC = {
  RELATION: 1,
  ASSIGNMENT: 2,
  LOGICAL_OR: 3,
  LOGICAL_AND: 4,
  COMPARE: 5,
  EQUALITY: 6,
  SHIFT: 7,
  ADD: 8,
  MULTIPLY: 9,
  MATCH: 10,
  IN: 11,
  UNARY: 12,
  // Calls, `.`, `[]`, selectors and lambdas bind tighter than every operator.
  POSTFIX: 13,
};

// Words that cannot name anything, though they can name an attribute or a variable.
const RESERVED = [
  "and",
  "case",
  "class",
  "default",
  "define",
  "else",
  "elsif",
  "false",
  "function",
  "if",
  "in",
  "inherits",
  "node",
  "or",
  "true",
  "undef",
  "unless",
];

// Reserved words that are not also literals.
const RESERVED_OPERATORS = RESERVED.filter((word) => !["default", "false", "true", "undef"].includes(word));

// Functions that may be called without parentheses at the start of a statement.
const STATEMENT_FUNCTIONS = [
  "debug",
  "info",
  "notice",
  "warning",
  "err",
  "fail",
  "import",
  "realize",
  "return",
  "break",
  "next",
];

module.exports = grammar({
  name: "puppet",

  word: ($) => $.identifier,

  reserved: {
    global: (_) => RESERVED,
  },

  externals: ($) => [
    $.heredoc_start,
    $._heredoc_body_start,
    $.heredoc_content,
    $.heredoc_end,
    $._lone_dollar,
    // A `(` on the line of the token before it, which makes it a call.
    $._call_paren,
    // A `::` in a variable name that a name follows: in a string, any other is text.
    $._variable_separator,
    // These three are lexed by the scanner only where a heredoc body must interrupt them.
    $.comment,
    $._double_string_content,
    $._single_string_content,
    $._error_sentinel,
  ],

  extras: ($) => [$.comment, $._unterminated_comment, $.heredoc_body, /\s/],

  supertypes: ($) => [$.expression, $.literal, $.statement, $.type],

  conflicts: ($) => [
    [$._search_operand, $.expression],
    [$._search_call, $.expression],
    [$._identifier, $.composite_type],
    [$._statement_call, $.expression],
    [$.type_declaration, $.expression],
  ],

  rules: {
    source_file: ($) => repeat($._separated_statement),

    // Statements need no separator, but a `;` may follow each.
    _separated_statement: ($) => seq($.statement, optional(";")),

    statement: ($) =>
      choice(
        $.class_definition,
        $.node_definition,
        $.defined_resource_type,
        $.function_declaration,
        $.plan_definition,
        $.type_declaration,
        $.application_definition,
        $.site_definition,
        $.capability_mapping,
        $._keyword_statement,
        $._operand,
        $.relation,
      ),

    // Statements that open with a keyword. They can be chained, but are not values.
    _keyword_statement: ($) =>
      choice(
        $.require_statement,
        $.include_statement,
        $.contain_statement,
        $.tag_statement,
        alias($._statement_call, $.function_call),
      ),

    // What may stand where a value is taken. Resource expressions are not part of `expression`, as
    // `if $a == Foo {` would be ambiguous, and neither are assignments, as `!$a = 1` is invalid.
    _operand: ($) => choice($.expression, $.assignment, $.resource_declaration, $.resource_default),

    relation: ($) =>
      prec.left(
        PREC.RELATION,
        seq(
          choice($._operand, $._keyword_statement, $.relation),
          choice("->", "~>", "<-", "<~"),
          choice($._operand, $._keyword_statement),
        ),
      ),

    block: ($) => seq("{", repeat($._separated_statement), "}"),

    class_definition: ($) =>
      seq("class", $._identifier, optional($.parameter_list), optional($.class_inherits), $.block),

    class_inherits: ($) => seq("inherits", $._identifier),

    node_definition: ($) => seq("node", sep1($.node_name, ","), optional(","), $.block),

    node_name: ($) => choice($.identifier, $.string, $.regex, $.default),

    defined_resource_type: ($) => seq("define", $._identifier, optional($.parameter_list), $.block),

    function_declaration: ($) =>
      seq("function", $._identifier, optional($.parameter_list), optional($._return_type), $.block),

    // A Bolt task plan.
    plan_definition: ($) => seq("plan", $._identifier, optional($.parameter_list), $.block),

    // Application orchestration, which Puppet 7 removed.
    application_definition: ($) => seq("application", $._identifier, optional($.parameter_list), $.block),

    site_definition: ($) => seq("site", $.block),

    capability_mapping: ($) =>
      seq(
        field("type", choice($._identifier, $.resource_reference)),
        choice("produces", "consumes"),
        field("capability", $._identifier),
        "{",
        optional($._attributes),
        "}",
      ),

    type_declaration: ($) =>
      prec.right(seq("type", $._identifier, optional($.class_inherits), "=", choice($.type, $.hash))),

    parameter_list: ($) => seq("(", optional(seq(sep1($.parameter, ","), optional(","))), ")"),

    parameter: ($) => seq(optional($.type), optional("*"), $.variable, optional(seq("=", $.expression))),

    assignment: ($) =>
      prec.right(PREC.ASSIGNMENT, seq(choice($.variable, $.array), choice("=", "+=", "-="), $._operand)),

    resource_declaration: ($) =>
      seq(
        optional(choice(field("virtual", "@"), field("exported", "@@"))),
        field("type", choice($._identifier, "class", $.resource_reference)),
        "{",
        sep1($._resource_block, ";"),
        optional(";"),
        "}",
      ),

    _resource_block: ($) => seq(field("title", $.expression), ":", optional($._attributes)),

    // Defaults (`File { }`), and overrides of a reference or of collected resources.
    resource_default: ($) =>
      prec(
        1,
        seq(
          field("type", choice($._identifier, $.resource_reference, $.resource_collector)),
          "{",
          optional($._attributes),
          "}",
        ),
      ),

    _attributes: ($) => seq(sep1($.attribute, ","), optional(",")),

    attribute: ($) =>
      seq(
        field(
          "name",
          choice(
            "*",
            $.expression,
            // Words that start an expression or a statement may still name an attribute.
            alias(choice("apply", ...RESERVED_OPERATORS), $.identifier),
          ),
        ),
        choice("=>", "+>"),
        field("value", $._operand),
      ),

    require_statement: ($) => seq("require", $._statement_arguments),

    include_statement: ($) => seq("include", $._statement_arguments),

    contain_statement: ($) => seq("contain", $._statement_arguments),

    tag_statement: ($) => seq("tag", $._statement_arguments),

    // `include($a), $b` lists two values, and `include($a, $b)` lists them in parentheses.
    _statement_arguments: ($) =>
      choice(
        prec.right(sep1($.expression, ",")),
        seq("(", $.expression, ",", optional(seq(sep1($.expression, ","), optional(","))), ")"),
      ),

    // Without parentheses; with them it is an ordinary `function_call`, which is a value.
    _statement_call: ($) =>
      choice(
        prec.right(1, seq($._statement_function, optional(sep1($.expression, ",")))),
        // `notice ($a), $b`: the parentheses belong to the first argument only.
        prec.right(
          seq($._statement_function, alias($._call_paren, "("), $.expression, ")", repeat1(seq(",", $.expression))),
        ),
      ),

    _statement_function: ($) => alias(choice(...STATEMENT_FUNCTIONS), $.identifier),

    // Trailing `key => value` arguments form a hash without braces.
    _arguments: ($) => seq(alias($._call_paren, "("), optional(seq(sep1($._argument, ","), optional(","))), ")"),

    _argument: ($) => choice($._operand, $.attribute),

    function_call: ($) => prec.right(PREC.POSTFIX, seq($.expression, $._arguments, optional($.lambda))),

    // A Bolt `apply` block takes resources in braces, without lambda parameters.
    apply_expression: ($) => seq("apply", $._arguments, $.block),

    lambda: ($) => seq("|", optional($._lambda_parameters), "|", optional($._return_type), $.block),

    _return_type: ($) => seq(">>", $.type),

    iterator_statement: ($) =>
      prec(
        PREC.POSTFIX,
        seq(
          // Only a method takes a lambda without parentheses: after any other value, as in the
          // default of `|$i, $j = 1|`, the `|` closes the parameters.
          field("iterator", $.field_expression),
          "|",
          optional($._lambda_parameters),
          "|",
          optional($._return_type),
          $.block,
        ),
      ),

    _lambda_parameters: ($) => seq(sep1($._lambda_parameter, ","), optional(",")),

    _lambda_parameter: ($) => choice($.variable, alias($._lambda_typed_parameter, $.parameter)),

    _lambda_typed_parameter: ($) =>
      choice(
        seq($.type, optional("*"), $.variable, optional(seq("=", $.expression))),
        seq("*", $.variable, optional(seq("=", $.expression))),
        seq($.variable, "=", $.expression),
      ),

    if_statement: ($) => seq("if", $.expression, $.block, repeat($.elsif_statement), optional($.else_statement)),

    elsif_statement: ($) => seq("elsif", $.expression, $.block),

    else_statement: ($) => seq("else", $.block),

    unless_statement: ($) => seq("unless", $.expression, $.block, optional($.else_statement)),

    case_statement: ($) => seq("case", $.expression, "{", repeat(choice($.case_item, $.default_case)), "}"),

    case_item: ($) => seq(sep1($.expression, ","), optional(","), ":", $.block),

    default_case: ($) => prec(1, seq("default", ":", $.block)),

    resource_collector: ($) =>
      seq(
        choice($.identifier, $.class_identifier),
        choice(seq("<|", optional($.search_expression), "|>"), seq("<<|", optional($.search_expression), "|>>")),
      ),

    selector: ($) => prec.left(PREC.POSTFIX, seq($.expression, "?", "{", optional($._attributes), "}")),

    type: ($) => choice($.builtin_type, $.identifier, $.class_identifier, $.composite_type),

    builtin_type: (_) =>
      choice(
        "Boolean",
        "Integer",
        "Float",
        "String",
        "Array",
        "Hash",
        "Regexp",
        "Variant",
        "Data",
        "Undef",
        "Default",
        "File",
      ),

    composite_type: ($) =>
      seq(
        choice($.builtin_type, $.identifier, $.class_identifier),
        $._open_bracket,
        sep1(choice($._type_argument, $.attribute), ","),
        optional(","),
        "]",
      ),

    _type_argument: ($) =>
      choice(
        $.type,
        $.hash,
        $.array,
        $.string,
        $.regex,
        $.number,
        $.float,
        $.boolean,
        $.undef,
        $.default,
        $.variable,
        $.unary_expression,
      ),

    search_expression: ($) =>
      choice(
        seq($.identifier, choice("==", "!="), $._search_operand),
        prec.left(2, seq($.search_expression, "and", $.search_expression)),
        prec.left(1, seq($.search_expression, "or", $.search_expression)),
        seq("(", $.search_expression, ")"),
      ),

    // Not an `expression`: a binary expression would swallow the `and`/`or` joining two comparisons.
    _search_operand: ($) =>
      choice($.variable, $._identifier, $.literal, $.array, alias($._search_call, $.function_call)),

    _search_call: ($) => seq($._identifier, $._arguments),

    expression: ($) =>
      choice(
        $.unary_expression,
        $.binary_expression,
        $.parenthesized_expression,
        $.function_call,
        $.apply_expression,
        $.iterator_statement,
        $.if_statement,
        $.unless_statement,
        $.case_statement,
        $.field_expression,
        $.selector,
        $.resource_collector,
        $.variable,
        $._identifier,
        $._statement_function,
        // `type($value)` is a function, although `type` also declares an alias.
        alias("type", $.identifier),
        $.array,
        $.hash,
        $.literal,
        $.default,
      ),

    unary_expression: ($) =>
      prec(PREC.UNARY, seq(field("operator", choice("!", "-", "*")), field("argument", $.expression))),

    binary_expression: ($) => {
      const table = [
        ["or", PREC.LOGICAL_OR],
        ["and", PREC.LOGICAL_AND],
        [">", PREC.COMPARE],
        [">=", PREC.COMPARE],
        ["<=", PREC.COMPARE],
        ["<", PREC.COMPARE],
        ["==", PREC.EQUALITY],
        ["!=", PREC.EQUALITY],
        ["<<", PREC.SHIFT],
        [">>", PREC.SHIFT],
        ["+", PREC.ADD],
        ["-", PREC.ADD],
        ["*", PREC.MULTIPLY],
        ["/", PREC.MULTIPLY],
        ["%", PREC.MULTIPLY],
        ["=~", PREC.MATCH],
        ["!~", PREC.MATCH],
        ["in", PREC.IN],
      ];

      return choice(
        ...table.map(([operator, precedence]) => {
          return prec.left(
            precedence,
            seq(
              field("left", $.expression),
              // @ts-ignore
              field("operator", operator),
              field("right", $.expression),
            ),
          );
        }),
      );
    },

    parenthesized_expression: ($) => seq("(", $._operand, ")"),

    field_expression: ($) =>
      prec(
        PREC.POSTFIX,
        seq($.expression, ".", choice($._identifier, alias(choice(...RESERVED_OPERATORS), $.identifier))),
      ),

    // `$0`, `$1`, ... hold the captures of the last regular expression match.
    variable: ($) =>
      seq("$", choice(alias($._variable_name, $.identifier), alias($._qualified_variable_name, $.class_identifier))),

    _variable_name: (_) => token.immediate(/[a-zA-Z0-9_]+/),

    _qualified_variable_name: ($) =>
      choice(
        seq(
          alias($._variable_name, $.identifier),
          repeat1(seq(alias($._variable_separator, "::"), alias($._variable_name, $.identifier))),
        ),
        repeat1(seq(alias($._variable_separator, "::"), alias($._variable_name, $.identifier))),
      ),

    array: ($) => seq("[", optional(seq(sep1($._operand, ","), optional(","))), "]"),

    hash: ($) => seq("{", optional($._attributes), "}"),

    literal: ($) =>
      choice($.resource_reference, $.number, $.float, $.string, $.regex, $.boolean, $.undef, $.heredoc_start),

    // Also an access into any other value, such as `$facts['os']`.
    resource_reference: ($) =>
      prec(PREC.POSTFIX, seq($.expression, $._open_bracket, sep1($._argument, ","), optional(","), "]")),

    // As in Puppet, a `[` after a space starts an array, not an access.
    _open_bracket: (_) => alias(token.immediate(prec(1, "[")), "["),

    number: (_) => token(choice("0", /[1-9][0-9_]*/, /0[0-7]+/, /0[xX][0-9a-fA-F][0-9a-fA-F_]*/)),

    float: (_) => token(choice(/\d+\.\d+([eE][+-]?\d+)?/, /\d+[eE][+-]?\d+/)),

    string: ($) =>
      choice(
        seq(
          '"',
          repeat(
            choice(
              alias($._double_string_content, $.string_content),
              // A `$` that starts no interpolation, as in "^x$".
              alias($._lone_dollar, $.string_content),
              $.escape_sequence,
              alias($._double_literal_backslash, $.string_content),
              $.interpolation,
              $.variable,
            ),
          ),
          '"',
        ),
        seq(
          "'",
          repeat(
            choice(
              alias($._single_string_content, $.string_content),
              alias($._single_escape_sequence, $.escape_sequence),
              alias($._single_literal_backslash, $.string_content),
            ),
          ),
          "'",
        ),
      ),

    _double_string_content: (_) => token.immediate(prec(1, /[^"$\\]+/)),

    _single_string_content: (_) => token.immediate(prec(1, /[^'\\]+/)),

    // A backslash before any other character is literal. A token of its own: one that went on
    // past the backslash would lose to a comment in a string such as "# a\n".
    _double_literal_backslash: (_) => token.immediate(prec(1, /\\[^nrts$"'\\u\r\n]/)),

    // In single quotes only `\'` and `\\` are escapes.
    _single_literal_backslash: (_) => token.immediate(prec(1, /\\[^'\\]/)),

    _single_escape_sequence: (_) => token.immediate(prec(2, /\\['\\]/)),

    escape_sequence: (_) =>
      token.immediate(seq("\\", choice(/[^u\r]/, /\r\n?/, /u[0-9a-fA-F]{4}/, /u\{[0-9a-fA-F]+\}/, "u"))),

    interpolation: ($) => seq("${", choice($._operand, $._keyword_variable), "}"),

    // In `${if}`, `${class['a']}` and `${apply.foo}` a keyword names a variable.
    _keyword_variable: ($) =>
      choice(
        alias(choice("apply", ...RESERVED_OPERATORS), $.identifier),
        alias($._keyword_access, $.resource_reference),
        alias($._keyword_field, $.field_expression),
      ),

    _keyword_access: ($) => seq($._keyword_variable, $._open_bracket, sep1($.expression, ","), optional(","), "]"),

    _keyword_field: ($) => seq($._keyword_variable, ".", $._identifier),

    // The body follows the line that holds `@(TAG)`, so it can appear between any two tokens.
    heredoc_body: ($) =>
      seq(
        $._heredoc_body_start,
        repeat(choice($.heredoc_content, $.interpolation, $.variable, $.escape_sequence)),
        $.heredoc_end,
      ),

    // One line, with `\/` for a slash. A leading `*` would start a block comment.
    // Negative precedence: where an operator may follow, `/` divides.
    regex: (_) => token(prec(-1, seq("/", /([^*\/\\\n]|\\.)([^\/\\\n]|\\.)*/, "/"))),

    boolean: (_) => choice("true", "false"),

    undef: (_) => "undef",

    default: (_) => prec(-1, "default"),

    _identifier: ($) => choice($.class_identifier, $.identifier),

    // The `::` inside a name follows it directly; a leading one starts an absolute name such as `::stdlib`.
    class_identifier: ($) =>
      prec.right(
        1,
        seq(
          choice(seq(choice($.identifier, $._statement_function), $._name_separator), "::"),
          $._name_segment,
          repeat(seq($._name_separator, $._name_segment)),
        ),
      ),

    // A reserved word may follow `::`, as in `apache::default`.
    _name_segment: ($) => choice($.identifier, alias(choice(...RESERVED), $.identifier)),

    _name_separator: (_) => alias(token.immediate(prec(1, "::")), "::"),

    // A bare word may hold hyphens, as in `display-name => 'x'`.
    identifier: (_) => /[a-zA-Z_]([a-zA-Z0-9_-]*[a-zA-Z0-9_])?/,

    // A block comment that runs to the end of the file is one token that then lacks its `*/`. It is
    // an error, and no later `/*` rescans the rest of the file.
    _unterminated_comment: ($) => seq($._open_comment, "*/"),

    _open_comment: (_) => token(seq("/*", /([^*]|\*+[^*/])*\**/)),

    comment: (_) =>
      token(
        choice(
          seq("#", /[^\r\n]*/),
          // Not nested: the body is any text without `*/`, closed by the first `*/`.
          seq("/*", /([^*]|\*+[^*/])*/, /\*+\//),
        ),
      ),
  },
});

/**
 * Creates a rule to match one or more occurrences of `rule` separated by `sep`
 *
 * @param {RegExp | Rule | string} rule
 *
 * @param {RegExp | Rule | string} sep
 *
 * @returns {SeqRule}
 */
function sep1(rule, sep) {
  return seq(rule, repeat(seq(sep, rule)));
}
