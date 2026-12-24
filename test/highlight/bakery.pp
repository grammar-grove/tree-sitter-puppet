# Open the shop.
# <- comment
class bakery::till($float = 20) {
# <- keyword
  include bakery::oven
  # <- include
  #       ^ namespace
  $sign = @("SIGN")
  #       ^ string.special
    Open ${float}
    # <- string
    | SIGN
  #   ^ string.special
  if $float > 0 {
  # <- conditional
    $loaves.each |$loaf| { notice("sold", true) }
    #            ^ punctuation.delimiter
    #              ^ parameter
    #                      ^ function.call
    #                                     ^ boolean
  }
}
