# Vendored code (do not edit by hand)

The build reads pages with parse5, a standards-based HTML parser (the same rules browsers use), so it knows
exactly where each marked element starts and ends. It is copied here so the build never installs anything
from the internet and nobody has to keep a package up to date.

| Package | Version | Licence | npm integrity of the tarball it was copied from |
|---|---|---|---|
| parse5 | 8.0.1 | MIT (`parse5/LICENSE`) | sha512-z1e/HMG90obSGeidlli3hj7cbocou0/wa5HacvI3ASx34PecNjNQeaHNo5WIZpWofN9kgkqV1q5YvXe3F0FoPw== |
| entities | 8.0.0 | BSD-2-Clause (`entities/LICENSE`) | sha512-zwfzJecQ/Uej6tusMqwAqU/6KL2XaB2VZ2Jg54Je6ahNBGNH6Ek6g3jjNCF0fG9EWQKGZNddNjU5F1ZQn/sBnA== |

What was copied: every `.js` file under each package's `dist/` folder, plus its `LICENSE`. Nothing else.
Two edits, so it runs without a package manager:

- `parse5/tokenizer/index.js`: `from 'entities/decode'` became `from '../../entities/decode.js'`
- `parse5/serializer/index.js`: `from 'entities/escape'` became `from '../../entities/escape.js'`

entities 8 needs Node 20.19 or newer; the workflow pins Node 22.
The build uses parse5 only to find where tags start and end (`sourceCodeLocationInfo`). It never uses
parse5 to write HTML: every byte that is not marked is copied from the original page.
