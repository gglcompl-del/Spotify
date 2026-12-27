FROM python:3.12-alpine
WORKDIR /app
COPY . .
CMD ["sh", "-c", "python -m http.server ${PORT:-10000} --bind 0.0.0.0"]




