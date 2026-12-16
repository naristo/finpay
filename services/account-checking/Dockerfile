FROM golang:1.23-alpine AS build
WORKDIR /src
COPY go.mod ./
COPY *.go ./
RUN go mod tidy \
    && CGO_ENABLED=0 GOOS=linux go build -o /out/account-checking .

FROM alpine:3.21
RUN adduser -D -u 10001 appuser
WORKDIR /app
COPY --from=build /out/account-checking /app/account-checking
USER appuser
EXPOSE 8083
ENTRYPOINT ["/app/account-checking"]
