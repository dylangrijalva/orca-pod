# How Orca finds Compose previews

Orca parses the current Kotlin editor buffer with a Lezer Kotlin grammar. It resolves annotations on top-level functions marked with AndroidX `Composable`. An ordinary composable, an annotation class by itself, and annotation text in comments or strings leave the file in Code mode. Unsaved declarations can appear before they are buildable. Rendering uses the saved file and requires the Android CLI to confirm the exact JVM method in the selected Gradle module and variant.

## Annotation visibility

Explicit AndroidX imports, aliases, fully qualified names and unambiguous single-package wildcard imports are supported. Same-package declarations take precedence over wildcard imports. Multiple wildcard imports can make a name unresolved. The resolver follows custom annotation definitions, including nested definitions and repeated AndroidX previews. The four AndroidX templates supported by the fixture’s tooling dependency are `PreviewLightDark`, `PreviewScreenSizes`, `PreviewFontScale` and `PreviewDynamicColors`. The CLI supplies the variant count and configuration for each function.

Orca searches the active module and statically declared local project dependencies visible through `implementation`, `api` and `compileOnly`. It follows exported `api` dependencies transitively. A local binary library can declare a custom preview through a class-level JVM annotation. For example, a module can use `implementation(files("libs/design-previews.aar"))`. Orca inspects runtime-visible and runtime-invisible annotations in the JAR or the AAR’s `classes.jar`. Source-retention metadata is unavailable after compilation. Arbitrary custom annotations supplied only by Maven coordinates, file trees, dynamic dependency declarations or secondary nested AAR libraries remain unresolved at editor time.

The source index reads regular files inside the authorized local project. It bounds the scan to 32 dependency modules, 5,000 directory entries, 24 MiB of Kotlin input and 512 KiB per source or build file. It supports up to eight local binary libraries with a 4 MiB archive limit, a 4 MiB total class-data limit per archive, 2,048 entries and 128 KiB per class. Opening a Kotlin file performs no Gradle or CLI build.

## Source and target identity

The active file must belong to a conventional `src/<sourceSet>/java` or `src/<sourceSet>/kotlin` tree in an Android application or library. Orca locates the nearest Gradle settings file and reads literal module includes and directory mappings. It recognizes literal Android plugin IDs and plugin aliases in the standard Gradle version catalog. Builds that establish module directories, apply Android plugins or remap source directories through custom build logic can fall outside this static model.

The variant picker uses literal build types and simple product flavors. Multiple matching debug flavors require a choice. Computed or multidimensional flavors may require entering the exact variant. Source-set membership must still map to the selected variant. A transparent JVM method name or literal `@file:JvmName` / `@JvmName` supplies the backend selector. Kotlin multifile facades, ambiguous overloaded method names, member-function previews and nonstandard JVM names have limited or unavailable support. An overload can be made distinguishable with its own literal `@JvmName`.

A SHA-256 key covers a preview’s annotated signature, import context and the indexed custom annotation metadata. Deleting one repeated annotation invalidates the old variants even if the function still exists. A body-only edit preserves the identity so the editor can label the previous image stale.

## Reproduce binary annotation discovery

First run the fixture check described in the [renderer verification guide](compose-preview-backend.md). It builds the local annotation module. From the repository root, run the binary check with the same JDK, SDK and Android CLI configuration.

```sh
pnpm exec tsx tests/fixtures/compose-preview/verify-binary.ts
```

The check creates a temporary Android app with the fixture sources and the annotation module’s compiled classes. It verifies both JAR and AAR dependencies without copying the annotation module’s source. On the verified macOS host, the source model identified the direct and nested custom annotations in both formats. Real CLI rendering produced two named variants for each function. The Day and Night PNGs measured 368 × 189 pixels and had distinct contents.
