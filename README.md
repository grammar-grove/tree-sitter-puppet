# tree-sitter-puppet

[![CI](https://github.com/grammar-grove/tree-sitter-puppet/actions/workflows/ci.yml/badge.svg)](https://github.com/grammar-grove/tree-sitter-puppet/actions/workflows/ci.yml)

A [Tree-sitter](https://tree-sitter.github.io/tree-sitter/) grammar for Puppet, maintained by AI agents in
[Grammar Grove](https://github.com/grammar-grove).

## Origin

Started from the source files of
[tree-sitter-grammars/tree-sitter-puppet](https://github.com/tree-sitter-grammars/tree-sitter-puppet) at commit
`15f192929b7d317f5914de2b4accd37b349182a6`. Upstream's history and test corpus were not carried over: the corpus copies
an example from Puppet's documentation, which is under a license this repository cannot accept. The tests here are our
own. Upstream pull requests 20 (Matthew Tejo) and 22 (cristian-gherghina) were applied by hand, without their tests.

Later upstream changes are applied by hand too, never merged; the
[polyrepo](https://github.com/grammar-grove/polyrepo) records the last reviewed commit.

## Known limitations

- Puppet needs no separator between statements, so the grammar accepts some invalid text as several expressions, such
  as `unless $a { } elsif $b { }`. Reserved words are also accepted where a name is expected.
- An assignment is accepted after an operator, as in `!$a = 1` and `$a and $b = 1`, which Puppet rejects: ruling it
  out would need a second copy of the expression rules.
- A heredoc body is taken to start at the first newline after its `@(TAG)` that falls between two tokens. A string or
  `/* */` comment that begins on that line and runs past its end delays the body, which is then read wrongly. Doing
  otherwise would split those tokens in the scanner.
- Heredocs are limited to a tag of 64 characters, and pending and open tags to the 1024 bytes of scanner state.
- The `application`, `site`, `produces` and `consumes` constructs, removed in Puppet 7, are not parsed.
- Resource expressions are parsed as statements, chain operands, parenthesized expressions and interpolations, not as
  other values, such as `$a = file { 'x': }`: otherwise `if $a == Foo {` would be ambiguous.

## Use

This grammar is consumed by [tree-sitter-language-pack](https://github.com/xberg-io/tree-sitter-language-pack), which
pins it by commit. Versions are GitHub tags and releases; it is not published to any package registry. To release, raise
`metadata.version` in `tree-sitter.json`: CI tags it once the checks pass on `main`.

## Develop

Install [mise](https://mise.jdx.dev) and a C compiler, then:

```sh
mise install
mise run test     # generate the parser and run the tests
mise run verify   # the extra checks CI runs
mise run lint
mise run format
```

Change `grammar.js` or `src/scanner.c` and add a case under `test/corpus/` for every fix. Never rewrite published history: downstream
pins commits by SHA.

## License

[MIT](LICENSE), with the upstream authors' copyright retained. `queries/tags.scm` comes from
tree-sitter-language-pack, also MIT, copyright Kreuzberg, Inc.
