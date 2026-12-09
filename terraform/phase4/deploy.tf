resource "aws_cloudwatch_log_group" "image_build" {
  name              = local.build_log_group
  retention_in_days = 14
}

resource "aws_iam_role" "image_build" {
  name = "${local.name}-image-build"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy" "image_build" {
  role = aws_iam_role.image_build.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:GetObjectVersion"]
        Resource = "${aws_s3_bucket.releases.arn}/releases/game/*"
      },
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.image_build.arn}:*"
      },
    ]
  })
}

data "aws_iam_role" "deploy" {
  for_each = local.deployment_prefixes

  name = "${local.name}-${each.key}-deploy"
}

resource "aws_ssm_parameter" "deployment" {
  name  = "${local.ssm_prefix}/deployment"
  type  = "String"
  value = jsonencode(local.release_deployment)
}

resource "aws_iam_role_policy" "publish_site" {
  for_each = local.deployment_prefixes

  role = data.aws_iam_role.deploy[each.key].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect    = "Allow"
        Action    = "s3:ListBucket"
        Resource  = aws_s3_bucket.site.arn
        Condition = { StringLike = { "s3:prefix" = [each.value, "${each.value}/*"] } }
      },
      {
        Effect = "Allow"
        Action = ["s3:GetObject", "s3:GetObjectVersion", "s3:PutObject"]
        Resource = [
          "${aws_s3_bucket.site.arn}/${each.value}/*",
          "${aws_s3_bucket.releases.arn}/releases/${each.key}/*",
        ]
      },
      {
        Effect   = "Allow"
        Action   = ["cloudfront:CreateInvalidation", "cloudfront:GetInvalidation"]
        Resource = aws_cloudfront_distribution.validation.arn
      },
      {
        Effect   = "Allow"
        Action   = "ssm:GetParameter"
        Resource = aws_ssm_parameter.deployment.arn
      },
    ]
  })
}

resource "aws_iam_role_policy" "deploy_game" {
  role = data.aws_iam_role.deploy["game"].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["lambda:GetFunctionConfiguration", "lambda:UpdateFunctionCode"]
        Resource = "arn:aws:lambda:${local.region}:${local.account_id}:function:${local.room_function_name}"
      },
      {
        Effect   = "Allow"
        Action   = ["ssm:GetParameter", "ssm:PutParameter"]
        Resource = aws_ssm_parameter.release.arn
      },
      {
        Effect   = "Allow"
        Action   = "lambda:CreateMicrovmImage"
        Resource = "*"
        Condition = {
          StringEquals = {
            "aws:RequestTag/Project"     = local.tags.Project
            "aws:RequestTag/Environment" = local.tags.Environment
            "aws:RequestedRegion"        = local.region
          }
        }
      },
      {
        Effect = "Allow"
        Action = [
          "lambda:GetMicrovmImage", "lambda:GetMicrovmImageBuild", "lambda:GetMicrovmImageVersion",
          "lambda:TagResource", "lambda:UpdateMicrovmImage", "lambda:UpdateMicrovmImageVersion",
        ]
        Resource = local.image_arn
      },
      {
        Effect    = "Allow"
        Action    = "lambda:PassNetworkConnector"
        Resource  = "*"
        Condition = { StringEquals = { "aws:RequestedRegion" = local.region } }
      },
      {
        Effect    = "Allow"
        Action    = "iam:PassRole"
        Resource  = aws_iam_role.image_build.arn
        Condition = { StringEquals = { "iam:PassedToService" = "lambda.amazonaws.com" } }
      },
    ]
  })
}
