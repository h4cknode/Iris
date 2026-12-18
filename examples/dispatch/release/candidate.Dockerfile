ARG BASE
FROM ${BASE}
COPY reserve.sql complete.sql warehouse.js ./
