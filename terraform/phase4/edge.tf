data "archive_file" "room_origin" {
  type        = "zip"
  output_path = "${path.module}/edge-router.zip"

  source {
    filename = "room-origin.cjs"
    content = templatefile("${path.module}/room-origin.cjs.tftpl", {
      region = local.region
      table  = aws_dynamodb_table.rooms.name
    })
  }
}

resource "aws_iam_role" "room_origin" {
  name = "${local.name}-origin"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = ["lambda.amazonaws.com", "edgelambda.amazonaws.com"] }
    }]
  })
}

resource "aws_iam_role_policy" "room_origin" {
  role = aws_iam_role.room_origin.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = "dynamodb:GetItem"
        Resource = aws_dynamodb_table.rooms.arn
        Condition = {
          "ForAllValues:StringLike" = { "dynamodb:LeadingKeys" = ["ROUTE#*"] }
          Null                      = { "dynamodb:LeadingKeys" = "false" }
        }
      },
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:*:${local.account_id}:log-group:/aws/lambda/us-east-1.${local.name}-origin:*"
      },
    ]
  })
}

resource "aws_lambda_function" "room_origin" {
  provider         = aws.edge
  function_name    = "${local.name}-origin"
  role             = aws_iam_role.room_origin.arn
  runtime          = "nodejs22.x"
  handler          = "room-origin.handler"
  architectures    = ["x86_64"]
  timeout          = 5
  publish          = true
  filename         = data.archive_file.room_origin.output_path
  source_code_hash = data.archive_file.room_origin.output_base64sha256

  depends_on = [aws_iam_role_policy.room_origin]
}
