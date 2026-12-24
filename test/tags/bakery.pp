class bakery::till inherits bakery::shop {
#     ^ definition.class
#                           ^ reference.class
  include bakery::oven
  #       ^ reference.class
  service { 'bakery': ensure => running }
  # <- reference.type
  notice('open')
  # <- reference.call
}

define bakery::loaf($weight) { }
#      ^ definition.type

function bakery::label($name) { $name }
#        ^ definition.function

node 'till.example.test' { }
#     ^ definition.module
