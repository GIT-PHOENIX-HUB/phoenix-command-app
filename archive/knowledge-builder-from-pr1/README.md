# Knowledge Builder from pull request #1, archived 2026-12-25

These four files are the Knowledge Builder as pull requests #1 and #10 left it.
They were written for the screens and theme that have since moved to
`archive/screens-before-gateway-schemas-20261215/`, so they no longer build.
They are kept for reference and are not part of the build.

| Archived | Now |
|---|---|
| `knowledge-builder.types.ts` (was `src/types/knowledge-builder.ts`) | `src/learn/types.ts` |
| `knowledge-builder-api.ts` (was `src/api/`) | `src/api/contracts.ts`, `src/api/client.ts` |
| `KnowledgeBuilder.jsx`, `KnowledgeBuilderScreen.tsx` | `src/screens/LearnScreen.tsx` |

Two things were deliberately not carried over:

- **The three sample code lessons** in `knowledge-builder-api.ts`. Review on pull
  request #1 found mistakes in them, and nobody at Phoenix has checked them. The
  app now shows a lesson only when the office's lesson service sends one.
  **Needs Shane's check before any of this text is used to teach.**
- **Showing samples when the service cannot be reached.** The app now says the
  lessons are not connected instead.

The Functions key that pull request #10 removed is not in these files.
