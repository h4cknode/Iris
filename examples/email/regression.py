"""Read Bun's JUnit report without loading any candidate code in the desk."""
import json
import sys
from xml.etree import ElementTree


def inspect(xml):
    if not xml or "<!" in xml:
        raise ValueError("Missing or unsupported report")
    root = ElementTree.fromstring(xml)
    suites = root.findall("testsuite")
    if root.tag != "testsuites" or len(suites) != 1:
        raise ValueError("Expected one suite")
    cases = suites[0].findall("testcase")
    failed = 0
    reproduced = 0
    names = []
    for case in cases:
        if case.get("file") != "regression.test.js" or not case.get("name"):
            raise ValueError("Unexpected test")
        names.append((case.get("classname", ""), case.get("name")))
        if not len(case):
            continue
        if len(case) != 1 or case[0].tag != "failure":
            raise ValueError("Skipped or incomplete test")
        failure = case[0]
        failed += 1
        if (failure.get("message") == "Export limit exceeded"
                and "at exportCSV (export.js:" in (failure.text or "")):
            reproduced += 1
        elif failure.get("type") != "AssertionError":
            raise ValueError("Unexpected test error")
    for node in (root, suites[0]):
        if (not cases or int(node.attrib["tests"]) != len(cases)
                or int(node.attrib["failures"]) != failed or int(node.attrib["skipped"])
                or int(node.get("errors", "0"))):
            raise ValueError("Inconsistent test counts")
    return dict(names=sorted(names), failed=failed, reproduced=reproduced)


if __name__ == "__main__":
    try:
        print(json.dumps(inspect(sys.stdin.read())))
    except (ValueError, KeyError, ElementTree.ParseError):
        sys.exit(1)
