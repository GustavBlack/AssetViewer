# Security policy

## Supported versions

Security fixes are provided for the current release line, **0.6.x**. Older
releases may be asked to upgrade before a report is investigated.

## Reporting a vulnerability

Please report security issues privately through GitHub:

1. Open the repository's **Security** tab.
2. Choose **Report a vulnerability**.
3. Describe the issue, the affected version, and the smallest file or steps that
   reproduce it.

Do not open a public issue for a security problem, and do not attach confidential
model files. If a sample file is needed, reduce it to the smallest file that still
triggers the issue.

## Scope

AssetViewer parses untrusted 3D files. The Format Gate (extension check, magic
sniff, size and point/triangle budgets, loader dispatch, post-load re-check) is the
first line of defence; a bypass, a crash, or a resource-exhaustion path in a loader
is in scope. The Electron shell, IPC surface, protocol handlers and file-association
code are also in scope.

Reports about the third-party engines (Draco, Basis, occt-import-js, web-ifc,
rhino3dm) should go to their upstream projects as well; we will still track the
version we ship.
