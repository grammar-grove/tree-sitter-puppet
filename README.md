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

- Puppet needs no separator between statements, so invalid text such as `foo bar` is accepted as two expressions.
  Puppet rejects these after parsing.
- Heredoc tags are limited to 254 characters, and the tags that are pending or open at one time to the 1024 bytes that
  tree-sitter keeps of a scanner's state.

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
