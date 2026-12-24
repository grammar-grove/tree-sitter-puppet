; Scopes

[
  (block)
  (defined_resource_type)
  (parameter_list)
  (class_definition)
  (node_definition)
  (resource_declaration)
  (selector)
  (iterator_statement)
  (lambda)
  (function_declaration)
  (plan_definition)
  (case_statement)
  (hash)
  (array)
] @local.scope

; References

[
  (identifier)
  (class_identifier)
  (variable)
] @local.reference

; Definitions

(attribute [(identifier) (variable)] @local.definition)

(function_declaration
  [(identifier) (class_identifier)] @local.definition)

(include_statement [(identifier) (class_identifier)] @local.definition)

(parameter (variable) @local.definition)

(class_definition
  [(identifier) (class_identifier)] @local.definition)

(plan_definition
  [(identifier) (class_identifier)] @local.definition)

(node_definition
  (node_name (identifier) @local.definition))

(resource_declaration
  [(identifier) (class_identifier)] @local.definition)

(assignment . (variable) @local.definition)
