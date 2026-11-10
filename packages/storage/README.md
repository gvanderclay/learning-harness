# @learning-harness/storage

`defaultAppPaths(home)` defines the app's five default private locations:
credentials, allowed-folder settings, debug capture, the PDF text/vector store
and PDF models. Pass home explicitly; this Node-builtins-only package reads no
environment, looks up no home directory and performs no filesystem I/O.

Callers retain environment/option precedence, relative-override resolution,
admission/protection rules and lazy directory creation. These defaults are not
validated or prepared paths, and this package does not provide filesystem helpers.
