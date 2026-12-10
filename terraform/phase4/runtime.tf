resource "aws_cloudwatch_log_group" "microvm" {
  name              = "/aws/lambda-microvms/${local.name}-runtime"
  retention_in_days = 14
}

resource "aws_iam_role" "microvm" {
  name = "${local.name}-runtime"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy" "microvm" {
  role = aws_iam_role.microvm.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
      Resource = "${aws_cloudwatch_log_group.microvm.arn}:*"
    }]
  })
}
